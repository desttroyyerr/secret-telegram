import {Component, createEffect, createResource, on, onCleanup, onMount, Show} from 'solid-js';
import {createMutable} from 'solid-js/store';
import {animateValue} from '@helpers/animateValue';
import {getAppWindow} from '@helpers/appWindow';
import focusInput from '@helpers/dom/focusInput';
import createFocusTrap from '@helpers/dom/focusTrap';
import {keepMe} from '@helpers/keepMe';
import Modes from '@config/modes';
import pause from '@helpers/schedulers/pause';
import throttle from '@helpers/schedulers/throttle';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import AccountController from '@lib/accounts/accountController';
import commonStateStorage from '@lib/commonStateStorage';
import I18n, {i18n} from '@lib/langPack';
import {usePasscodeActions} from '@lib/passcode/actions';
import {MAX_PASSCODE_LENGTH} from '@lib/passcode/constants';
import {useLockScreenHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import type PasswordInputField from '@components/passwordInputField';
import type {StateSettings} from '@config/state';
import ripple from '@components/ripple';
import Space from '@components/space';
import styles from '@components/passcodeLock/passcodeLockScreen.module.scss';
import PasswordMonkeyTsx from '@components/passcodeLock/passwordMonkeyTsx';
import SimplePopup from '@components/passcodeLock/simplePopup';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {applySecretView, clearSecretMode, matchSecretCode, type SecretCodeKind} from '@lib/secretMode';
import {canUseFaceId, unlockKeyWithFaceId} from '@lib/secretMode/faceId';

keepMe(ripple);


type StateStore = {
  isMonkeyHidden: boolean;
  isError: boolean;
  tooManyAttempts: boolean;
  passcode: string;
  isLogoutPopupOpen: boolean;
  gradientRenderer?: ChatBackgroundGradientRenderer;
};


const MAX_ATTEMPTS = 5;
const MAX_ATTEMPTS_TIMEOUT_SEC = 60;
const CAN_ATTEMPT_AGAIN_KEY = joinDeepPath('passcode', 'canAttemptAgainOn');
const saveCanAttemptAgainOn = (settings: StateSettings, time: number | null) => {
  settings.passcode.canAttemptAgainOn = time;
  return commonStateStorage.setSettings(settings, {keys: [CAN_ATTEMPT_AGAIN_KEY]});
};


const PasscodeLockScreen: Component<{
  onUnlock: () => void;
  fromLockIcon?: HTMLElement;
  onAnimationEnd?: () => void;
}> = (props) => {
  let container: HTMLDivElement;
  let passwordInputField: PasswordInputField;
  let passwordMonkeyContainer: HTMLDivElement;

  let attempts = 0;

  const {isMyPasscode, unlockWithPasscode, unlockWithKey} = usePasscodeActions();
  const {InputFieldTsx, PasswordInputField, apiManagerProxy, rootScope} = useLockScreenHotReloadGuard();

  const store = createMutable<StateStore>({
    isMonkeyHidden: !!props.fromLockIcon,
    isError: false,
    tooManyAttempts: false,
    passcode: '',
    isLogoutPopupOpen: false
  });

  const [totalAccounts] = createResource(() => AccountController.getUnencryptedTotalAccounts());

  onMount(() => {
    attempts = 0;
    const doc = container.ownerDocument;
    const trap = createFocusTrap(container);
    trap.activate();
    onCleanup(() => trap.deactivate());

    const lockIcon = props.fromLockIcon;
    if(lockIcon) (async() => {
      const lockIconRect = lockIcon.getBoundingClientRect();
      const rect = passwordMonkeyContainer.getBoundingClientRect();

      lockIcon.style.setProperty('--x', (rect.left + (rect.width / 2)) + 'px');
      lockIcon.style.setProperty('--y', (rect.top + (rect.height / 2)) + 'px');
      lockIcon.style.setProperty('--scale', (rect.width / lockIconRect.width) + '');
      lockIcon.classList.add('passcode-lock-screen__animated-lock-icon--shift-body')

      await pause(500);

      lockIcon.classList.add('passcode-lock-screen__animated-lock-icon--disappear')
      store.isMonkeyHidden = false;

      await pause(400);
      lockIcon.remove();
      props.onAnimationEnd?.();
    })();

    const listenerDoc = Modes.a11y ? doc : getAppWindow().document;
    const listener = (e: KeyboardEvent) => {
      if(!Modes.a11y) {
        const activeDoc = getAppWindow().document;
        if(activeDoc.activeElement && activeDoc.activeElement.tagName === 'INPUT') return;
      } else if(e.defaultPrevented || store.isLogoutPopupOpen ||
        e.target !== doc.body && e.target !== container) return;
      focusInput(passwordInputField.input, e);
    };
    listenerDoc.addEventListener('keydown', listener);
    onCleanup(() => {
      listenerDoc.removeEventListener('keydown', listener);
    });
  });

  let cancelAnimation: () => void;

  function rotateBackgroundGradient() {
    cancelAnimation?.();

    if(store.gradientRenderer) {
      let progress = 0;
      cancelAnimation = animateValue(0, 1, 200, (p) => progress = p);
      store.gradientRenderer.toNextPosition(() => progress);
    }
  }

  const rotateBackgroundGradientThrottled = throttle(rotateBackgroundGradient, 100, true);

  createEffect(on(() => store.passcode, () => {
    rotateBackgroundGradientThrottled();

    store.isError = false;
    store.tooManyAttempts = false;
  }));

  onCleanup(() => {
    store.passcode = '';
    (passwordInputField.input as HTMLInputElement).value = '';
  });

  const canSubmit = () => !!store.passcode && store.passcode.length <= MAX_PASSCODE_LENGTH;

  const canAttempt = async() => {
    const settings = structuredClone(await commonStateStorage.get('settings', false));
    const canAttemptAgainOn = settings?.passcode?.canAttemptAgainOn;
    if(!canAttemptAgainOn) return true;

    if(canAttemptAgainOn > Date.now()) return false;

    store.tooManyAttempts = false;
    attempts = 0;
    saveCanAttemptAgainOn(settings, null);
    return true;
  };

  // * the lock screen stays over everything while the sessions end, and nothing is told here, whoever is looking:
  // * whether the other sessions can be ended (in a session's first day they cannot) is shown beforehand, under the
  // * codes in Settings. Failed or not, this device signs out
  const runPanic = async(kind: Exclude<SecretCodeKind, 'hidden'>, cloudPassword?: string) => {
    const {appAccountManager} = bindManagersToSession(rootScope.managers);
    const deleted = kind === 'wipe' && await appAccountManager.deleteAccount('', cloudPassword).then(() => true, () => false);
    cloudPassword = '';
    if(!deleted) {
      await appAccountManager.resetAuthorizations().catch(() => {});
    }

    clearSecretMode();
    apiManagerProxy.invokeVoid('forceLogout', undefined);
  };

  const onFaceId = async(auto?: boolean) => {
    if(isSubmiting) return;
    isSubmiting = true;
    try {
      const key = await unlockKeyWithFaceId();
      if(!key) return;
      await unlockWithKey(key);
      await applySecretView(key, false);
      props.onUnlock();
    } catch{
      // * a scan asked for by itself and turned down (or refused by the browser for want of a tap) leaves the button
      if(!auto) store.isError = true;
    } finally {
      isSubmiting = false;
    }
  };

  const [faceIdAvailable] = createResource(() => canUseFaceId());

  // * the app opening asks for the face at once; a lock from the lock icon is the user's own and waits for the button.
  // * A page in the background can not ask: the scan waits until it is seen
  let autoFaceIdAsked = false;
  createEffect(() => {
    if(!faceIdAvailable() || props.fromLockIcon || autoFaceIdAsked) return;
    autoFaceIdAsked = true;
    const doc = container.ownerDocument;
    const ask = () => {
      if(doc.visibilityState !== 'visible') return;
      doc.removeEventListener('visibilitychange', ask);
      void onFaceId(true);
    };

    doc.addEventListener('visibilitychange', ask);
    onCleanup(() => doc.removeEventListener('visibilitychange', ask));
    ask();
  });

  let isSubmiting = false;
  const onSubmit = async(e?: Event) => {
    e?.preventDefault();
    if(isSubmiting) return;

    isSubmiting = true;
    let secret: Awaited<ReturnType<typeof matchSecretCode>>;

    try {
      if(!(await canAttempt())) {
        store.tooManyAttempts = true;
      } else if(canSubmit() && await isMyPasscode(store.passcode)) {
        await unlockWithPasscode(store.passcode);
        await applySecretView(await EncryptionKeyStore.get(), false);
        props.onUnlock();
      } else if(canSubmit() && (secret = await matchSecretCode(store.passcode))) {
        await unlockWithKey(secret.encryptionKey);
        if(secret.kind === 'hidden') {
          await applySecretView(secret.encryptionKey, true);
          props.onUnlock();
        } else {
          await runPanic(secret.kind, secret.cloudPassword);
        }
      } else {
        attempts ++;
        store.isError = true;
        if(attempts > MAX_ATTEMPTS) {
          store.tooManyAttempts = true;
          const settings = structuredClone(await commonStateStorage.get('settings', false));
          await saveCanAttemptAgainOn(settings, Date.now() + MAX_ATTEMPTS_TIMEOUT_SEC * 1000);
        }
      }
    } catch{
      store.isError = true;
    } finally {
      isSubmiting = false;
    }
  };

  const input = (
    <InputFieldTsx
      InputFieldClass={PasswordInputField}
      instanceRef={(value) => void (passwordInputField = value)}
      class={styles.Input}
      value={store.passcode}
      onRawInput={(value) => void (store.passcode = value)}
      label="PasscodeLock.EnterYourPasscode"
      errorLabel={
        store.tooManyAttempts ?
          'PasscodeLock.TooManyAttempts' :
          store.isError ?
            'PasscodeLock.WrongPasscode' :
            undefined
      }
      maxLength={MAX_PASSCODE_LENGTH}
    />
  );


  return (
    <div ref={container} class={styles.Container}>
      <div class={styles.Wallpaper} style={{'background-image': 'url(assets/img/lock-bg.jpg)'}} />
      <div class={styles.Card}>
        <PasswordMonkeyTsx
          hidden={store.isMonkeyHidden}
          ref={passwordMonkeyContainer}
          passwordInputField={passwordInputField}
        />
        <Space amount="1.125rem" />
        <form action="" onSubmit={onSubmit}>
          {input}
          <Space amount="1rem" />
          <button
            type={Modes.a11y ? 'submit' : 'button'}
            onMouseDown={Modes.a11y ? undefined : () => {
              onSubmit();
            }}
            class={`btn-primary btn-color-primary btn-large ${styles.SubmitButton}`}
            disabled={!store.passcode}
          >
            {i18n('PasscodeLock.Proceed')}
          </button>
          {!Modes.a11y && <button hidden aria-hidden="true" style={{visibility: 'hidden', height: '0', width: '0'}} type='submit' />}
        </form>
        <Show when={faceIdAvailable()}>
          <Space amount="0.75rem" />
          <button
            type="button"
            class={`btn-primary btn-transparent btn-large ${styles.SubmitButton}`}
            onClick={() => void onFaceId()}
          >
            Face ID
          </button>
        </Show>
        <Space amount="1.625rem" />
        <div class={styles.Description}>
          {
            i18n(
              totalAccounts() > 1 ?
                'PasscodeLock.ForgotPasscode.MultipleAccounts' :
                'PasscodeLock.ForgotPasscode.OneAccount',
              [
                <button
                  class={styles.LogoutButton}
                  data-text-link
                  aria-label={I18n.format('LogOut', true)}
                  onClick={() => {
                    store.isLogoutPopupOpen = true;
                  }}
                /> as HTMLButtonElement
              ]
            )
          }
        </div>
      </div>

      <SimplePopup
        visible={store.isLogoutPopupOpen}
        title={i18n('LogOut')}
        description={i18n('PasscodeLock.LogoutPopup.Description')}
        confirmButtonContent={i18n('LogOut')}
        onConfirm={() => {
          apiManagerProxy.invokeVoid('forceLogout', undefined);
        }}
        onClose={() => void(store.isLogoutPopupOpen = false)}
      />
    </div>
  );
};

export default PasscodeLockScreen;
