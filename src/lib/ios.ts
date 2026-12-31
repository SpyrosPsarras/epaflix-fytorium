export type IosMode = 'tab' | 'home-screen' | null;

/** How an iPhone or iPad opened the site, or null on any other device. */
export function iosMode(device: { userAgent: string; maxTouchPoints: number; standalone?: boolean }): IosMode {
  // iPadOS reports itself as a Mac. No Mac has a touch screen.
  const ios = /iPhone|iPad|iPod/.test(device.userAgent) || (device.userAgent.includes('Macintosh') && device.maxTouchPoints > 1);
  if (!ios) return null;
  return device.standalone ? 'home-screen' : 'tab';
}
