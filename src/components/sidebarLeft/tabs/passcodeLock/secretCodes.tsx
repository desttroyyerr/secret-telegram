import {createResource, createSignal, For, Show} from 'solid-js';
import {usePasscodeActions} from '@lib/passcode/actions';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import {hasSealedCloudPassword, hasSecretCode, matchSecretCode, removeSecretCode, setSecretCode, type SecretCodeKind} from '@lib/secretMode';
import {disableFaceId, enrollFaceId, isFaceIdSupported} from '@lib/secretMode/faceId';
import {getFaceIdRecord} from '@lib/secretMode';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import Section from '@components/section';
import type {AppPasscodeLockTab as AppPasscodeLockTabClass} from '@components/solidJsTabs';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {toast} from '@components/toast';

const CODES: {kind: SecretCodeKind, icon: Icon, title: string, description: string, danger?: boolean}[] = [{
  kind: 'hidden',
  icon: 'eyecross',
  title: 'Код скрытых чатов',
  description: 'Открывает только скрытые чаты.'
}, {
  kind: 'logout',
  icon: 'logout',
  title: 'Код выхода',
  description: 'Завершает все сеансы на всех устройствах и выходит отсюда.',
  danger: true
}, {
  kind: 'wipe',
  icon: 'delete',
  title: 'Код удаления аккаунта',
  description: 'Удаляет аккаунт Telegram навсегда и выходит отсюда. Спросит облачный пароль: без него Telegram удалит аккаунт только через неделю.',
  danger: true
}];

const formatDate = (timestamp: number) => new Date(timestamp * 1000).toLocaleString('ru-RU', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit'
});

const text = (value: string) => document.createTextNode(value);

const SecretCodesSection = () => {
  const [tab, {AppPasscodeEnterPasswordTab, AppPasscodeLockTab}] = useSuperTab<typeof AppPasscodeLockTabClass>();
  const {isMyPasscode} = usePasscodeActions();
  const {Row, confirmationPopup} = useHotReloadGuard();

  const [version, setVersion] = createSignal(0);
  const isSet = (kind: SecretCodeKind) => (version(), hasSecretCode(kind));
  const isFaceIdOn = () => (version(), !!getFaceIdRecord());

  const isTaken = async(code: string, kind: SecretCodeKind) => {
    if(await isMyPasscode(code)) return true;
    const match = await matchSecretCode(code);
    return !!match && match.kind !== kind;
  };

  const {appAccountManager} = tab.managers;
  const [resetAvailableAt] = createResource(() => appAccountManager.getResetAuthorizationsAvailableAt().catch((): number => 0));

  const getSubtitle = (kind: SecretCodeKind, description: string) => {
    version();
    if(!hasSecretCode(kind)) return description;
    if(kind === 'hidden') return 'Задан';

    const parts = ['Задан'];
    if(kind === 'wipe') {
      parts.push(hasSealedCloudPassword(kind) ? 'с облачным паролем' : 'без облачного пароля: удаление через неделю');
    }

    const availableAt = resetAvailableAt();
    if(availableAt > Date.now() / 1000) {
      parts.push(`другие сеансы завершит только с ${formatDate(availableAt)}, раньше Telegram не даёт`);
    }

    return parts.join(' · ');
  };

  const saveCode = async(kind: SecretCodeKind, code: string, otherTab: {slider: {sliceTabsUntilTab: (...args: any[]) => void}, close: () => void}, cloudPassword?: string) => {
    await setSecretCode(kind, code, await EncryptionKeyStore.get(), cloudPassword);
    setVersion((v) => v + 1);
    otherTab.slider.sliceTabsUntilTab(AppPasscodeLockTab, otherTab);
    otherTab.close();
    toast('Код сохранён');
  };

  const askCloudPassword = (kind: SecretCodeKind, code: string) => {
    tab.slider.createTab(AppPasscodeEnterPasswordTab)
    .open({
      onSubmit: async(cloudPassword, otherTab) => {
        if(!(await appAccountManager.isCloudPasswordValid(cloudPassword))) {
          toast('Неверный облачный пароль');
          throw {};
        }

        await saveCode(kind, code, otherTab, cloudPassword);
        code = cloudPassword = '';
      },
      buttonText: 'PasscodeLock.Next',
      inputLabel: 'PleaseEnterCurrentPassword'
    }, 'TwoStepVerification');
  };

  const askCode = (kind: SecretCodeKind) => {
    tab.slider.createTab(AppPasscodeEnterPasswordTab)
    .open({
      onSubmit: async(first) => {
        if(await isTaken(first, kind)) {
          toast('Этот код уже занят другим действием');
          throw {};
        }

        tab.slider.createTab(AppPasscodeEnterPasswordTab)
        .open({
          onSubmit: async(second, otherTab) => {
            if(second !== first) throw {};
            first = '';
            if(kind === 'wipe' && await appAccountManager.hasCloudPassword()) {
              askCloudPassword(kind, second);
              return;
            }

            await saveCode(kind, second, otherTab);
            second = '';
          },
          buttonText: 'PasscodeLock.SetPasscode',
          inputLabel: 'PasscodeLock.ReEnterPasscode'
        }, 'PasscodeLock.ReEnterPasscode');
      },
      buttonText: 'PasscodeLock.Next',
      inputLabel: 'PasscodeLock.EnterAPasscode'
    }, 'PasscodeLock.EnterAPasscode');
  };

  const onCodeClick = (kind: SecretCodeKind, title: string) => {
    if(!isSet(kind)) {
      askCode(kind);
      return;
    }

    confirmationPopup({
      title: text(title) as any,
      description: text('Код уже задан. Поставить новый или убрать его?') as any,
      button: {text: text('Убрать код') as any, isDanger: true},
      cancelButton: {text: text('Поставить новый') as any, callback: () => void askCode(kind)}
    })
    .then(() => {
      removeSecretCode(kind);
      setVersion((v) => v + 1);
    })
    .catch(() => {});
  };

  const onFaceIdClick = async() => {
    if(isFaceIdOn()) {
      disableFaceId();
      setVersion((v) => v + 1);
      toast('Face ID выключен');
      return;
    }

    try {
      await enrollFaceId(await EncryptionKeyStore.get());
      setVersion((v) => v + 1);
      toast('Face ID включён');
    } catch(err) {
      toast((err as Error)?.message === 'PRF_NOT_SUPPORTED' ?
        'Этот браузер не умеет открывать по Face ID. Нужен iOS 18 или новее.' :
        'Не получилось включить Face ID');
    }
  };

  const caption = (
    <>
      Каждый код вводится на том же экране, что и обычный. Чат скрывается долгим нажатием на него в списке.
      Коды и скрытые чаты хранятся только на этом устройстве. После смены основного кода их нужно задать снова.
    </>
  );

  return (
    <Section caption={caption as any}>
      <For each={CODES}>
        {(code) => (
          <Row clickable={() => onCodeClick(code.kind, code.title)}>
            <Row.Icon icon={code.icon} />
            <Row.Title>{code.title}</Row.Title>
            <Row.Subtitle>{getSubtitle(code.kind, code.description)}</Row.Subtitle>
          </Row>
        )}
      </For>
      <Show when={isFaceIdSupported()}>
        <Row clickable={onFaceIdClick}>
          <Row.Icon icon="lock" />
          <Row.Title>Face ID</Row.Title>
          <Row.Subtitle>{isFaceIdOn() ? 'Включён: открывает основной вид' : 'Открывать основной вид по лицу'}</Row.Subtitle>
        </Row>
      </Show>
    </Section>
  );
};

export default SecretCodesSection;
