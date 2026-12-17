/**
 * What initConnection says about this device: a short model ("iPhone, Safari") and the system ("iOS 18.7"), read
 * from the user agent, instead of the whole user-agent string. A user-agent string as a device model is what
 * scripted sign-ins look like to Telegram's anti-fraud
 */
export default function getDeviceDescription(userAgent: string, platform?: string) {
  const ua = userAgent || '';

  const browser =
    /\bEdg(?:e|A|iOS)?\//.test(ua) ? 'Edge' :
    /\b(?:OPR|Opera)\//.test(ua) ? 'Opera' :
    /\b(?:Firefox|FxiOS)\//.test(ua) ? 'Firefox' :
    /\b(?:Chrome|CriOS|Chromium)\//.test(ua) ? 'Chrome' :
    /\bSafari\//.test(ua) || /\bAppleWebKit\//.test(ua) ? 'Safari' :
    'Browser';

  let device: string, system: string;
  const ios = ua.match(/\b(iPhone|iPad|iPod)\b.*?\bOS (\d+(?:_\d+)*)/);
  const android = ua.match(/\bAndroid (\d+(?:\.\d+)*)/);
  if(ios) {
    device = ios[1];
    system = (ios[1] === 'iPad' ? 'iPadOS ' : 'iOS ') + ios[2].replace(/_/g, '.');
  } else if(android) {
    device = 'Android';
    system = 'Android ' + android[1];
  } else if(/\bWindows\b/.test(ua)) {
    device = 'PC';
    system = 'Windows';
  } else if(/\bMac OS X\b|\bMacintosh\b/.test(ua)) {
    // iPadOS asks for desktop sites as a Mac
    device = 'Mac';
    system = 'macOS';
  } else if(/\bCrOS\b/.test(ua)) {
    device = 'Chromebook';
    system = 'ChromeOS';
  } else if(/\bLinux\b/.test(ua)) {
    device = 'PC';
    system = 'Linux';
  } else {
    device = platform || 'Unknown device';
    system = platform || 'Unknown system';
  }

  return {deviceModel: `${device}, ${browser}`, systemVersion: system};
}
