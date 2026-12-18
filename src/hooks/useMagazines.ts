import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEMO_MAGAZINES } from '../demoData';
import {
  fetchMagazineCatalog,
  issueName,
  loadIds,
  magazineNotice,
  markMagazinesNotified,
  markMagazinesSeen,
  saveIds,
  type MagazineCatalog,
  type MagazineIssue,
} from '../lib/magazines';
import {
  BRICKBUDGET_CLOUD,
  connectBrickBudget,
  connectErrorText,
  disconnectBrickBudget,
  watchCloudAccount,
  watchCloudMagazines,
  type CloudAccount,
} from '../lib/brickBudgetCloud';
import {
  noticePermission,
  requestNoticePermission,
  showSystemNotice,
  type NoticePermission,
} from '../lib/systemNotice';

/** How often this PC's service is asked again (it reads the shop once a day); also while hidden, for the notices. */
const POLL_MS = 10 * 60_000;
/** The synced copy's marks, kept on this device (the service keeps its own, per PC). */
const SEEN_KEY = 'bt.magazines.seen.v1';
const NOTIFIED_KEY = 'bt.magazines.notified.v1';
/** The address a notice's tap opens (`open=magazines`, src/lib/quickAction.ts). */
export const MAGAZINES_PATH = '/?open=magazines';

/**
 * Where the list comes from: this PC's bt-magazines (`service`), BrickBudget's synced copy (`cloud`, the phone),
 * Demo Mode's made-up issues (`demo`), nowhere on this device (`none`), or still asking.
 */
export type MagazineSource = 'checking' | 'service' | 'cloud' | 'demo' | 'none';

/**
 * The synced copy's connection: not set up in this build (`off`), being looked up, nobody connected, the sign-in
 * popup open, or connected.
 */
export type CloudState = 'off' | 'checking' | 'signed-out' | 'connecting' | 'connected';

export interface MagazinesState {
  source: MagazineSource;
  issues: MagazineIssue[];
  /** The new issues not looked at yet (this PC's on the service, this device's on the synced copy). */
  unseen: string[];
  /** When the list was read from the shop (the service only). */
  readAt: string | null;
  /** The covers can be loaded (from the service on this PC; never from the shop). */
  covers: boolean;
  cloud: {
    state: CloudState;
    account: string | null;
    error: string | null;
    connect(): void;
    disconnect(): void;
  };
  notices: NoticePermission;
  /** Asks for the system notifications' permission (from a click). */
  enableNotices(): void;
  /** The new issues looked at (all without ids). */
  markSeen(ids?: string[]): void;
  reload(): void;
}

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);

/**
 * LT.MAGAZINES.MAKE: the Magazines view's data, read-only. On a PC, the catalog from bt-magazines while it answers,
 * with BrickBudget's wanted and bought on each issue (nothing is written there but the seen and notified marks).
 * Elsewhere, BrickBudget's synced copy once the user connects it (src/lib/brickBudgetCloud.ts). New issues reach the
 * bell (App) and, while the page is hidden and the user allowed them, a system notification, once per issue.
 *
 * `onOpen` is what a click on a notice shown without the service worker does (opens the view).
 */
export function useMagazines(
  isDemoMode: boolean,
  active: boolean,
  onOpen?: () => void
): MagazinesState {
  const [catalog, setCatalog] = useState<MagazineCatalog | null>(null);
  const [asked, setAsked] = useState(false);
  const [demoUnseen, setDemoUnseen] = useState<string[]>(DEMO_MAGAZINES.unseen);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      setCatalog(await fetchMagazineCatalog());
    } finally {
      loadingRef.current = false;
      setAsked(true);
    }
  }, []);

  // This PC's service: on start, when the page shows again, and every few minutes (hidden too, for the notices).
  useEffect(() => {
    if (!active || isDemoMode) return;
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    const onShow = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [active, isDemoMode, load]);

  // BrickBudget's synced copy, once this device has no service to ask and the build knows BrickBudget's project.
  const useCloud = active && !isDemoMode && asked && catalog === null && BRICKBUDGET_CLOUD !== null;
  const [cloudState, setCloudState] = useState<CloudState>(BRICKBUDGET_CLOUD ? 'checking' : 'off');
  const [account, setAccount] = useState<CloudAccount | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudIssues, setCloudIssues] = useState<MagazineIssue[] | null>(null);
  const [cloudNew, setCloudNew] = useState<string[]>([]);
  const [seen, setSeen] = useState<string[]>(() => loadIds(storage(), SEEN_KEY));
  const [notified, setNotified] = useState<string[]>(() => loadIds(storage(), NOTIFIED_KEY));

  useEffect(() => {
    if (!useCloud) return;
    let stopData = () => {};
    let stopAccount = () => {};
    try {
      stopAccount = watchCloudAccount((a) => {
        stopData();
        stopData = () => {};
        setAccount(a);
        setCloudIssues(null);
        setCloudNew([]);
        if (!a) {
          setCloudState('signed-out');
          return;
        }
        setCloudState('connected');
        stopData = watchCloudMagazines(a.uid, (part) => {
          if (part.issues) setCloudIssues(part.issues);
          if (part.newIds) setCloudNew(part.newIds);
          if (part.error !== undefined) setCloudError(part.error);
        });
      });
    } catch (e) {
      console.warn('Could not start the BrickBudget connection', e);
      queueMicrotask(() => {
        setCloudState('signed-out');
        setCloudError("Could not start BrickBudget's connection here.");
      });
    }
    return () => {
      stopAccount();
      stopData();
    };
  }, [useCloud]);

  const connect = useCallback(() => {
    setCloudError(null);
    setCloudState('connecting');
    connectBrickBudget().catch((e: unknown) => {
      setCloudError(connectErrorText(e));
      setCloudState((s) => (s === 'connecting' ? 'signed-out' : s));
    });
  }, []);
  const disconnect = useCallback(() => {
    setCloudError(null);
    void disconnectBrickBudget();
  }, []);

  let source: MagazineSource;
  if (isDemoMode) source = 'demo';
  else if (catalog) source = 'service';
  else if (!asked) source = 'checking';
  else if (!useCloud) source = 'none';
  else if (cloudState === 'connected') source = cloudIssues ? 'cloud' : 'checking';
  else source = cloudState === 'checking' ? 'checking' : 'none';

  const issues = useMemo(() => {
    if (source === 'demo') return DEMO_MAGAZINES.issues;
    if (source === 'service') return catalog?.issues ?? [];
    if (source === 'cloud') return cloudIssues ?? [];
    return [];
  }, [source, catalog, cloudIssues]);

  const unseen = useMemo(() => {
    if (source === 'demo') return demoUnseen;
    if (source === 'service') return catalog?.unseen ?? [];
    if (source !== 'cloud') return [];
    const known = new Set(issues.map((i) => i.id));
    const looked = new Set(seen);
    return cloudNew.filter((id) => known.has(id) && !looked.has(id));
  }, [source, demoUnseen, catalog, issues, seen, cloudNew]);

  const markSeen = useCallback(
    (ids?: string[]) => {
      const gone = (list: string[]) => (ids ? list.filter((id) => !ids.includes(id)) : []);
      if (source === 'demo') {
        setDemoUnseen(gone);
        return;
      }
      if (source === 'service') {
        setCatalog((c) => (c ? { ...c, unseen: gone(c.unseen), toNotify: gone(c.toNotify) } : c));
        void markMagazinesSeen(ids);
        return;
      }
      if (source === 'cloud') {
        const next = [...seen, ...(ids ?? unseen)];
        saveIds(storage(), SEEN_KEY, next);
        setSeen(next);
      }
    },
    [source, seen, unseen]
  );

  // System notifications: while the page is hidden and the user allowed them, once per issue (the service keeps
  // "once" for this PC, shared with BrickBudget's own page there; the synced copy's is kept on this device).
  const [notices, setNotices] = useState<NoticePermission>(noticePermission);
  const enableNotices = useCallback(() => {
    void requestNoticePermission().then(setNotices);
  }, []);
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') setNotices(noticePermission());
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    onOpenRef.current = onOpen;
  });
  const showing = useRef(new Set<string>());
  useEffect(() => {
    if (notices !== 'granted' || document.visibilityState !== 'hidden') return;
    const pending =
      source === 'service'
        ? (catalog?.toNotify ?? [])
        : source === 'cloud'
          ? unseen.filter((id) => !notified.includes(id))
          : [];
    const named = issues.filter((i) => pending.includes(i.id) && !showing.current.has(i.id));
    if (named.length === 0) return;
    const ids = named.map((i) => i.id);
    for (const id of ids) showing.current.add(id);
    const fromService = source === 'service';
    const { title, body } = magazineNotice(named.map(issueName));
    void showSystemNotice({
      title,
      body,
      tag: 'lego-magazines',
      url: MAGAZINES_PATH,
      onClick: () => onOpenRef.current?.(),
    }).then((shown) => {
      if (!shown) {
        for (const id of ids) showing.current.delete(id);
        return;
      }
      if (fromService) {
        void markMagazinesNotified(ids);
        setCatalog((c) =>
          c ? { ...c, toNotify: c.toNotify.filter((id) => !ids.includes(id)) } : c
        );
      } else {
        setNotified((list) => {
          const next = [...list, ...ids];
          saveIds(storage(), NOTIFIED_KEY, next);
          return next;
        });
      }
    });
  }, [notices, source, catalog, unseen, notified, issues]);

  const reload = useCallback(() => void load(), [load]);

  return {
    source,
    issues,
    unseen,
    readAt: source === 'demo' ? DEMO_MAGAZINES.lastSuccessAt : (catalog?.lastSuccessAt ?? null),
    covers: source === 'service',
    cloud: {
      state: isDemoMode || !BRICKBUDGET_CLOUD ? 'off' : cloudState,
      account: account?.name ?? null,
      error: cloudError,
      connect,
      disconnect,
    },
    notices,
    enableNotices,
    markSeen,
    reload,
  };
}
