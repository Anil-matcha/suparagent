// Content shared from another app arrives as `suparagent://expo-sharing`; show the screen that asks
// where to send it. Every other link is left as it is.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    if (new URL(path).hostname === 'expo-sharing') return '/share';
  } catch {
    // Not a full URL, so not a share.
  }
  return path;
}
