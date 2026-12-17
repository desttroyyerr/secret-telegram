import getDeviceDescription from '@environment/deviceDescription';

describe('getDeviceDescription', () => {
  test('an iPhone home-screen app', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    expect(getDeviceDescription(ua, 'iPhone')).toEqual({deviceModel: 'iPhone, Safari', systemVersion: 'iOS 18.7'});
  });

  test('Chrome on an iPad', () => {
    const ua = 'Mozilla/5.0 (iPad; CPU OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1';
    expect(getDeviceDescription(ua)).toEqual({deviceModel: 'iPad, Chrome', systemVersion: 'iPadOS 17.4.1'});
  });

  test('Android', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
    expect(getDeviceDescription(ua)).toEqual({deviceModel: 'Android, Chrome', systemVersion: 'Android 14'});
  });

  test('desktop', () => {
    expect(getDeviceDescription('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Edg/124.0'))
    .toEqual({deviceModel: 'PC, Edge', systemVersion: 'Windows'});
    expect(getDeviceDescription('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:125.0) Gecko/20100101 Firefox/125.0'))
    .toEqual({deviceModel: 'Mac, Firefox', systemVersion: 'macOS'});
  });

  test('nothing to read', () => {
    expect(getDeviceDescription('', 'Win32')).toEqual({deviceModel: 'Win32, Browser', systemVersion: 'Win32'});
  });
});
