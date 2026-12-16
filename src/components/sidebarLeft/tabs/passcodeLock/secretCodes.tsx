import {createSignal, For, Show} from 'solid-js';
import {usePasscodeActions} from '@lib/passcode/actions';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import {hasSecretCode, matchSecretCode, removeSecretCode, setSecretCode, type SecretCodeKind} from '@lib/secretMode';
import {disableFaceId, enrollFaceId, isFaceIdSupported} from '@lib/secretMode/faceId';
import {getFaceIdRecord} from '@lib/secretMode';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import Section from '@components/section';
import type {AppPasscodeLockTab} from '@components/solidJsTabs';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {toast} from '@components/toast';

const CODES: {kind: SecretCodeKind, icon: Icon, title: string, description: string, danger?: boolean}[] = [{
  kind: 'hidden',
  icon: 'eyecross',
  title: 'Код скрытых чатов',
  description: 'Открывает Telegram вместе со скрытыми чатами.'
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
  description: 'Завершает все сеансы и удаляет аккаунт Telegram навсегда. С облачным паролем Telegram удалит его через неделю.',
  danger: true
}];

const text = (value: string) => document.createTextNode(value);

const SecretCodesSection = () => {
  const [tab, {AppPasscodeEnterPasswordTab, AppPasscodeLockTab}] = useSuperTab<typeof AppPasscodeLockTab>();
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
            await setSecretCode(kind, second, await EncryptionKeyStore.get());
            first = second = '';
            setVersion((v) => v + 1);
            otherTab.slider.sliceTabsUntilTab(AppPasscodeLockTab, otherTab);
            otherTab.close();
            toast('Код сохранён');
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
            <Row.Subtitle>{isSet(code.kind) ? 'Задан' : code.description}</Row.Subtitle>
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
