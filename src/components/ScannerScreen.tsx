import { useScannerTable } from '../hooks/useScannerTable';
import { ScannerView } from './ScannerView';

/**
 * The Scanner view with its code table (LT.SCANNER.MAKE). Its own module so App loads it lazily: only a phone ever
 * opens it, and the table hook (the seed, the account's table) runs only while the Scanner shows.
 * `remoteUid` is the signed-in Firestore account, null in Demo Mode and on the Drive backend.
 */
export default function ScannerScreen({
  remoteUid,
  deviceKey,
  onBack,
}: {
  remoteUid: string | null;
  deviceKey: string;
  onBack(): void;
}) {
  const { state, loadError, resolve } = useScannerTable(remoteUid, deviceKey);
  return <ScannerView onBack={onBack} table={state} loadError={loadError} resolve={resolve} />;
}
