import { Alert, Platform } from 'react-native';

/** Ask before something hard to undo. Web uses the browser's dialog; phones use a native alert. */
export function confirmAction(title: string, message: string, yesLabel: string, onYes: () => void): void {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: yesLabel, style: 'destructive', onPress: onYes },
  ]);
}
