import { Share } from 'react-native';

/** Phones: hand the text to the share sheet (save to Files, mail it, open in a spreadsheet app). */
export async function exportTextFile(name: string, text: string, _type: string): Promise<boolean> {
  const result = await Share.share({ title: name, message: text });
  return result.action === Share.sharedAction;
}
