import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plus,
  LogIn,
  Package,
  ShoppingBag,
  RefreshCcw,
  RefreshCw,
  Loader2,
  X,
  Eye,
  AlertTriangle,
  LogOut as LogOutIcon,
  Palette,
  Gift,
  Webhook,
  BookOpen,
  Tag,
} from 'lucide-react';
import { useSets } from './hooks/useSets';
import { useSession } from './hooks/useSession';
import { WebStorageDialog } from './components/WebStorageDialog';
import { ServiceRefreshPanel } from './components/ServiceRefreshPanel';
import { LiveBuildMarker } from './components/BuildMarker';
import { usePlannedList } from './hooks/usePlannedList';
import { useRetiringWatch } from './hooks/useRetiringWatch';
import { useThemeBackfill } from './hooks/useThemeBackfill';
import { useTrayService } from './hooks/useTrayService';
import { useAppBadge } from './hooks/useAppBadge';
import { usePriceDrops } from './hooks/usePriceDrops';
import { useOnline } from './hooks/useOnline';
import {
  RetiringBell,
  RetiringToast,
  type DealBellEntry,
  type MagazineBellEntry,
} from './components/RetiringNotices';
import { MagazinesView } from './components/MagazinesView';
import { DealsView } from './components/DealsView';
import { useDealThreshold } from './hooks/useDealThreshold';
import { useDealWatch } from './hooks/useDealWatch';
import { countDeals, dealLists } from './lib/deals';
import { StatusFilterBottomBar, StatusFilterSwitch } from './components/StatusFilterBar';
import { filterSetsByStatus, type StatusFilter } from './lib/statusFilter';
import { useMagazines } from './hooks/useMagazines';
import { issueName } from './lib/magazines';
import { disconnectBrickBudget } from './lib/brickBudgetCloud';
import type { RetiringNotice } from './lib/retiringInbox';
import { firebaseSession } from './data/firebaseSession';
import { createFirestoreBackend, probeFirestore } from './data/firestoreBackend';
import { createDriveBackend, type DriveBackend } from './data/driveBackend';
import {
  SessionError,
  driveAccessToken,
  googleWebSession,
  isCancelledSignIn,
  loadGoogleSignIn,
} from './data/googleWebSession';
import type { DataBackend, SessionProvider } from './data/types';
import { DataSourceBanner } from './components/DataSourceBanner';
import { classifyFirebaseError, isProblem, stepsFor, type Health } from './lib/dataHealth';
import {
  FIRESTORE_PROBE_MS,
  canChooseSource,
  chooseDataSource,
  readSourcePreference,
  writeSourcePreference,
  type SourcePreference,
} from './lib/dataSource';
import { googleClientId } from './lib/googleConfig';
import { createDriveClient } from '../lib/drive/client';
import { isFresh, type DriveStatus } from '../lib/drive/layout';
import { pendingWritesMessage, settleOrPending } from './lib/pendingWrites';
import { onQuotaExhausted } from './lib/firestoreLog';
import { createQuotaWatch } from './lib/quotaWatch';
import {
  readQuickAction,
  watchQuickActions,
  withoutQuickAction,
  type QuickAction,
} from './lib/quickAction';
import { formatPrice as formatPriceUtil } from './lib/currency';
import { AppLogo } from './components/AppLogo';
import { SetCard, type SetCardFocus } from './components/SetCard';
import { SetSearch } from './components/SetSearch';
import { useSearchRegistries } from './hooks/useSearchRegistries';
import { GiftRegistryDialog } from './components/GiftRegistryDialog';
import { PlannedListDialog } from './components/PlannedListDialog';
import { TeachSourcePanel } from './components/TeachSourcePanel';
import { SourceIdInput } from './components/SourceIdInput';
import { detailsRefreshWrites, wantsMinifigures } from './lib/detailsRefresh';
import { batchRefreshPlan, priceRefreshWrites, setsToPrice } from './lib/priceRefresh';
import type { PageRun, StripPageRefresh } from './lib/localService';
import { fetchSetFigures, isMinifigureSeries } from './lib/minifigureSeries';
import { withSetDates } from './lib/setDates';
import { compareSets } from './lib/sortSets';
import {
  ALL_THEMES,
  NO_THEME,
  collectThemes,
  filterSetsByTheme,
  resolveThemeChoice,
  themeOptionLabel,
  themeSelectOptions,
} from '../lib/themes';
import { wantsTheme } from './lib/theme';
import { useDesktopWorker } from './hooks/useDesktopWorker';
import { useRefreshService } from './hooks/useRefreshService';
import { useLocalBrowser, useServiceGemini } from './hooks/useLocalBrowser';
import { withUrlTemplate } from './lib/priceSources';
import { Modal } from './components/Modal';
import { PriorityPicker } from './components/PriorityPicker';
import {
  Priority,
  DEFAULT_PRICE_SOURCES,
  PERMANENT_SOURCE_IDS,
  builtInLookupOf,
  isDesktopOnlySource,
  LegoSet,
  PriceHistory,
  SUPPORTED_CURRENCIES,
  isSupportedCurrency,
  isPriceQuote,
} from './types';
import { DEMO_SETS, demoPriceHistory } from './demoData';
import { readStoredString, readStoredJson, writeStored } from './lib/storage';
import { usePriceSources } from './hooks/usePriceSources';
import { lookupFetch } from './lib/platform';
import { scraperFailureOf } from './lib/desktopWorker';
import { firebaseAvailable } from './lib/firebase';
import { firebaseConfig } from './lib/firebaseConfig';
import { storageLine } from './lib/storageSummary';

// The website signs in to Firebase and reads and writes Firestore directly,
// or, with a Google client id, reads the desktop's copy through the account's
// Google Drive (src/lib/dataSource.ts).
// Never signed in: a website's Firebase session without Firebase, or its Google one without a client id.
const noSession: SessionProvider = {
  subscribe(listener) {
    listener(null);
    return () => {};
  },
  async signIn() {},
  async signOut() {},
  async hasAccess() {
    return true;
  },
};
const PRIMARY_SESSION = firebaseAvailable ? firebaseSession : noSession;
const DRIVE_SESSION = googleClientId ? googleWebSession : noSession;
const driveClient = createDriveClient(driveAccessToken);
// A website with both Firebase and a Google client id lets each device choose.
const canChoose = canChooseSource({
  firebase: firebaseAvailable,
  google: Boolean(googleClientId),
});

/** Reports a Firestore failure of the set list (classified) before the hooks see it. */
function watchFirestore(backend: DataBackend, onFailure: (err: unknown) => void): DataBackend {
  return {
    ...backend,
    subscribeSets: (onSets, onError) =>
      backend.subscribeSets(onSets, (err) => {
        onFailure(err);
        onError(err);
      }),
  };
}

/** Demo Mode's bell holds no retiring notices (the inbox on this device may be the signed-in user's). */
const NO_NOTICES: RetiringNotice[] = [];
const noop = () => {};

// Same rule as isValidSetNumber on the server; /api/teach-source rejects the
// whole request if any sample fails it.
const isValidTeachSet = (n: string) => /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/.test(n);

const getMockSets = (): LegoSet[] => {
  let sourceSets = DEMO_SETS;
  const parsed = readStoredJson<LegoSet[] | null>('cachedSets', null);
  if (Array.isArray(parsed) && parsed.length > 0) {
    // Older caches hold the dates in Timestamp JSON form.
    sourceSets = parsed.map(withSetDates);
  }
  // A visitor (nothing cached) gets the whole curated demo, in a fixed order,
  // so every feature is on show; the random pick below is for previewing the
  // demo with your own cached sets.
  if (sourceSets === DEMO_SETS) return DEMO_SETS;

  // selection: one from each priority, one minifigures series and at least one purchased
  const high = sourceSets.filter((s) => s.priority === 'high');
  const medium = sourceSets.filter((s) => s.priority === 'medium');
  const low = sourceSets.filter((s) => s.priority === 'low');
  const minifigs = sourceSets.filter(
    (s) => (s.minifigures && s.minifigures.length > 0) || isMinifigureSeries(s)
  );
  const purchased = sourceSets.filter((s) => s.status === 'ordered');

  const selected: LegoSet[] = [];
  const addRandom = (arr: LegoSet[]) => {
    if (arr.length > 0) {
      const rnd = arr[Math.floor(Math.random() * arr.length)];
      if (!selected.find((s) => s.id === rnd.id)) {
        selected.push(rnd);
      }
    }
  };

  addRandom(high);
  addRandom(medium);
  addRandom(low);
  addRandom(minifigs);
  addRandom(purchased);

  // If we couldn't find enough to show, just return the source Sets or defaults
  if (selected.length === 0) return DEMO_SETS;

  return selected;
};

const AVAILABLE_THEMES = [
  { id: 'classic', name: 'Classic Space' },
  { id: 'batman', name: 'Batman' },
  { id: 'star-wars', name: 'Star Wars' },
  { id: 'ninjago', name: 'Ninjago' },
  { id: 'hidden-side', name: 'Hidden Side' },
  { id: 'bionicle', name: 'Bionicle' },
  { id: 'technic', name: 'Technic' },
  { id: 'friends', name: 'Friends' },
  { id: 'castle', name: 'Castle/City' },
];

/** What a batch refresh covers: the sets in view (Update All), or the sets named, and with or without their details. */
interface BatchRefreshOptions {
  targets?: LegoSet[];
  /** Skip the details, minifigure and image steps: the strip's Refresh now (LT.REFRESH-STRIP.429). */
  pricesOnly?: boolean;
}

export default function App() {
  // undefined while a remembered session is being restored, then the user or null.
  // The website's Firebase session; and its Google session for the desktop's
  // copy through Drive.
  const { user: primaryUser } = useSession(PRIMARY_SESSION);
  const { user: driveUser } = useSession(DRIVE_SESSION);
  const [preference, setPreference] = useState<SourcePreference>(() => readSourcePreference());
  // Why Firestore failed (a problem, not just offline); kept until "Switch back".
  const [firestoreHealth, setFirestoreHealth] = useState<Health | null>(null);
  const choice = chooseDataSource({
    firebase: firebaseAvailable,
    google: Boolean(googleClientId),
    preference,
    firestoreFailed: firestoreHealth !== null,
    driveSignedIn: Boolean(driveUser),
  });
  const source = choice.source;
  const SESSION = source === 'drive' ? DRIVE_SESSION : PRIMARY_SESSION;
  const user = source === 'drive' ? driveUser : primaryUser;
  const uid = user?.uid ?? null;
  const googleSub = user?.googleSub ?? null;
  const email = user?.email ?? null;
  // The free quota being used up (LT.FIRESTORE-QUOTA.FIX-8): the SDK only logs it and retries, so the
  // notice is held while it keeps being reported (an error that does carry the code counts too) and
  // goes after a quiet stretch. While the desktop's copy stands in (source 'drive') it stays until
  // "Switch back", as every other problem does: the probe says when Firestore answers.
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const quotaWatch = useMemo(
    () =>
      createQuotaWatch({
        // Another problem already named stays (it is the one to act on).
        onOut: (detail) => setFirestoreHealth((h) => h ?? { kind: 'quota-exceeded', detail }),
        onQuiet: () =>
          setFirestoreHealth((h) =>
            h?.kind === 'quota-exceeded' && sourceRef.current === 'firestore' ? null : h
          ),
      }),
    []
  );
  useEffect(() => {
    if (!firebaseAvailable) return;
    const off = onQuotaExhausted((message) => quotaWatch.report(message.slice(0, 300)));
    return () => {
      off();
      quotaWatch.stop();
    };
  }, [quotaWatch]);
  const onFirestoreFailure = useCallback(
    (err: unknown) => {
      const health = classifyFirebaseError(err);
      if (health.kind === 'quota-exceeded') quotaWatch.report(health.detail ?? '');
      else if (isProblem(health)) setFirestoreHealth(health);
    },
    [quotaWatch]
  );
  // One backend per signed-in account, so the data hooks resubscribe only
  // when the account changes: Firestore, or the desktop's copy through Google
  // Drive.
  const backend = useMemo<DataBackend | null>(() => {
    if (!uid) return null;
    if (source === 'drive' && googleSub)
      return createDriveBackend({ sub: googleSub, by: email, client: driveClient });
    return watchFirestore(createFirestoreBackend(uid), onFirestoreFailure);
  }, [uid, googleSub, source, email, onFirestoreFailure]);
  const driveBackend = useMemo(
    () => (backend && 'delegateRefresh' in backend ? (backend as DriveBackend) : null),
    [backend]
  );
  // What the publishing desktop says about itself (status.json), through Drive.
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [driveChecked, setDriveChecked] = useState(false);
  useEffect(() => {
    setDriveStatus(null);
    setDriveChecked(false);
    if (!driveBackend) return;
    let first = true;
    return driveBackend.subscribeStatus((status) => {
      setDriveStatus(status);
      if (!first) setDriveChecked(true);
      first = false;
    });
  }, [driveBackend]);
  // While the desktop's copy stands in for a failed Firestore, Firestore is
  // tried again every 5 minutes; "Switch back" is offered once it answers.
  const [firestoreBack, setFirestoreBack] = useState(false);
  const probeUid = choice.switched ? (primaryUser?.uid ?? null) : null;
  useEffect(() => {
    setFirestoreBack(false);
    if (!probeUid) return;
    let stopped = false;
    const probe = () =>
      probeFirestore(probeUid).then(
        () => !stopped && setFirestoreBack(true),
        () => !stopped && setFirestoreBack(false)
      );
    void probe();
    const timer = setInterval(() => void probe(), FIRESTORE_PROBE_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [probeUid]);
  const switchBack = () => {
    setFirestoreHealth(null);
    setFirestoreBack(false);
  };
  // The sign-in popup needs the user's click, so the Google script loads before it.
  useEffect(() => {
    if (source === 'drive' || choice.offerDesktop) void loadGoogleSignIn().catch(() => {});
  }, [source, choice.offerDesktop]);
  const [signingInToDrive, setSigningInToDrive] = useState(false);
  // What needs Firebase: off while the website shows the desktop's copy through Drive.
  const firebaseUser = firebaseAvailable && source !== 'drive' ? (user ?? null) : null;
  const registriesAvailable = backend?.capabilities.registries !== false;
  const {
    sets,
    loading,
    error: setsError,
    addSet,
    updateSet,
    deleteSet,
    addPriceHistory,
    getPriceHistory,
  } = useSets(user, backend);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [mockSets, setMockSets] = useState<LegoSet[]>(() => getMockSets());
  // The local service's 04:00 refresh (service/), which writes Firestore.
  const refreshServiceOn = !isDemoMode && firebaseUser != null;
  const refreshService = useRefreshService(firebaseUser?.uid ?? null, refreshServiceOn);
  // The local service's lookup routes (src/lib/platform.ts): set details,
  // images and prices read with a real browser, no AI. Null when the
  // website's Gemini routes answer.
  const localReader = useLocalBrowser(!isDemoMode && user != null);

  // Cache sets whenever they change
  useEffect(() => {
    if (sets && sets.length > 0) {
      writeStored('cachedSets', sets);
    }
  }, [sets]);
  const [filter, setFilter] = useState<StatusFilter>('all');
  // LT.MAGAZINES.MAKE (design D): the magazines are a view of their own, opened from the header's Magazines
  // button, the bell or the open=magazines quick action; it shows in place of the sets, filter and stats.
  // LT.DEALS (the user's pick A): the Deals view is another view of its own, from the header's red
  // Deals button or a deal in the bell; the phone's bottom bar stays and a tap goes back to the sets.
  const [view, setView] = useState<'sets' | 'magazines' | 'deals'>('sets');
  const showMagazines = view === 'magazines';
  const showDeals = view === 'deals';
  const openMagazines = useCallback(() => setView('magazines'), []);
  const closeMagazines = useCallback(() => setView('sets'), []);
  const openDeals = useCallback(() => setView('deals'), []);
  const closeDeals = useCallback(() => setView('sets'), []);
  const [sortBy, setSortBy] = useState<string>('date-desc');
  // LT.THEME-FILTER: the LEGO theme (Star Wars, Ideas, ...) the list is narrowed to. This is the
  // sets' own field, not the app's look switcher (the "Looks" button). It combines with the
  // status filter and the sort; resolveThemeChoice drops it when no set carries it any more.
  const [themeFilter, setThemeFilter] = useState<string>(ALL_THEMES);
  const [isAdding, setIsAdding] = useState(false);
  const [newSetNumber, setNewSetNumber] = useState('');
  const [newPriority, setNewPriority] = useState<Priority>('medium');
  const [searchingLego, setSearchingLego] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeOperation, setActiveOperation] = useState<{ setId: string; message: string } | null>(
    null
  );
  const [isBatchRefreshing, setIsBatchRefreshing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [showPriceSourcesSetting, setShowPriceSourcesSetting] = useState(false);
  const [currentTheme, setCurrentTheme] = useState(() =>
    readStoredString('brickTrackerTheme', 'classic')
  );
  // The look switcher (the palette button, "Looks"): colours of the page, not a LEGO theme.
  const [showThemeSelector, setShowThemeSelector] = useState(false);
  const [showGiftRegistry, setShowGiftRegistry] = useState(false);
  const [showRegistriesNeedFirebase, setShowRegistriesNeedFirebase] = useState(false);
  const [showPlannedList, setShowPlannedList] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  // The click handler used to be the sign-in call itself, so a failure (on a
  // phone, typically a blocked sign-in pop-up) did nothing visible at all.
  const handleSignIn = async () => {
    setSignInError(null);
    try {
      await SESSION.signIn();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
      if (isCancelledSignIn(err)) return;
      console.error('Sign-in failed', err);
      setSignInError(
        code === 'auth/popup-blocked'
          ? 'Your browser blocked the Google sign-in window. Allow pop-ups for this site, then try again.'
          : err instanceof SessionError ||
              (err instanceof Error && err.message.startsWith('Sign-in'))
            ? err.message
            : 'Sign-in failed. Please try again.'
      );
    }
  };
  // Firebase failed: the click the Google sign-in popup needs, to show the desktop's copy.
  const handleUseDesktop = async () => {
    setSigningInToDrive(true);
    try {
      await googleWebSession.signIn();
    } catch (err) {
      if (!isCancelledSignIn(err))
        setActionError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setSigningInToDrive(false);
    }
  };
  // Changes still waiting for the desktop go out before the session ends.
  const handleSignOut = async () => {
    await driveBackend?.flush().catch(() => {});
    // The read-only BrickBudget connection (the magazines away from the PC) ends with the session.
    await disconnectBrickBudget().catch(() => {});
    setView('sets');
    await SESSION.signOut();
  };
  // An account that is not on this copy's allowlist (firestore.rules) is
  // signed straight out again on the website, with the reason on the sign-in
  // screen. Runs for a fresh sign-in and for a session remembered from before
  // the list existed.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void SESSION.hasAccess(user).then(async (ok) => {
      if (ok || cancelled) return;
      await SESSION.signOut();
      setSignInError(
        `This Brick Tracker is private: ${user.email ?? 'this Google account'} cannot sign in here.`
      );
    });
    return () => {
      cancelled = true;
    };
  }, [user, SESSION]);
  const [displayCurrency, setDisplayCurrency] = useState<string>(() =>
    readStoredString('legoDisplayCurrency', 'HUF')
  );
  const [exchangeRates, setExchangeRates] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    if (currentTheme === 'classic') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', currentTheme);
    }
    writeStored('brickTrackerTheme', currentTheme);
  }, [currentTheme]);

  // Planned sets that LEGO lists as last chance carry retiringSince (and sort first).
  const retiring = useRetiringWatch(sets, !isDemoMode && !loading && !setsError);
  const activeSets = isDemoMode ? mockSets : retiring.sets;
  // LT.THEME-AUTO: a set that has no theme yet (added before it was read by itself, or whose lookup
  // failed) is filed under the one LEGO.com or Brickset names, a few at a time while the page is open.
  useThemeBackfill(sets, updateSet, !isDemoMode && !loading && !setsError && user != null);
  const magazines = useMagazines(isDemoMode, isDemoMode || user != null, openMagazines);
  const magazineBell = useMemo<MagazineBellEntry | undefined>(() => {
    if (magazines.unseen.length === 0) return undefined;
    const names = magazines.issues.filter((i) => magazines.unseen.includes(i.id)).map(issueName);
    if (names.length === 0) return undefined;
    return { names, onOpen: openMagazines, onRead: () => magazines.markSeen() };
  }, [magazines, openMagazines]);

  // The count on the tray icon and the installed Chrome app's icon: the planned sets whose price dropped at the last
  // refresh (CHROME.LT.COUNT). It is null (icon left as it was) while loading, after a load error and in demo mode.
  // The tray icon itself is set up further down.
  const priceDrops = usePriceDrops(sets, !isDemoMode && !loading && !setsError);
  useAppBadge(priceDrops);

  useEffect(() => {
    fetch('/api/exchange-rates')
      .then((res) => res.json())
      .then((data) => {
        if (data.rates) {
          setExchangeRates({ ...data.rates, EUR: 1 });
        }
      })
      .catch((err) => console.error('Could not fetch exchange rates:', err));
  }, []);

  const {
    priceSources,
    savePriceSources,
    error: priceSourcesError,
  } = usePriceSources(backend, isDemoMode);

  // Sets a new source is taught with: planned sets that some shop already
  // prices first (likely to be stocked), then any other planned set.
  const teachSamples = useMemo(() => {
    const planned = sets.filter((s) => s.status === 'planned' && isValidTeachSet(s.setNumber));
    const priced = planned.filter((s) => Object.values(s.marketPrices ?? {}).some(isPriceQuote));
    const ordered = [...priced, ...planned.filter((s) => !priced.includes(s))].map(
      (s) => s.setNumber
    );
    return [...new Set(ordered)].slice(0, 3);
  }, [sets]);
  // Teaching through the local service needs its GEMINI_API_KEY; asked when the dialog opens.
  const serviceGemini = useServiceGemini(showPriceSourcesSetting && localReader === 'service');

  // Lives here rather than in its dialog so the published list keeps syncing
  // whenever the app is open, not only while the dialog is showing. Held back
  // while sets are loading or failed, so an empty/cached array is never synced.
  // Not through Drive: the public list is a Firestore document.
  const plannedList = usePlannedList(
    isDemoMode || source === 'drive' ? null : (user ?? null),
    sets,
    priceSources,
    !isDemoMode && !loading && !setsError
  );

  // The theme choice the page really uses: the state, unless its theme has vanished from the collection.
  const themeChoice = useMemo(
    () => resolveThemeChoice(activeSets, themeFilter),
    [activeSets, themeFilter]
  );
  // Let go of a theme that vanished, so it does not filter again if a set takes the name later.
  useEffect(() => {
    if (themeChoice !== themeFilter) setThemeFilter(themeChoice);
  }, [themeChoice, themeFilter]);
  // The sets of the chosen status: the theme select lists (and counts) the themes of these, so each
  // count is what choosing it will show.
  const statusSets = useMemo(() => filterSetsByStatus(activeSets, filter), [activeSets, filter]);
  const themeOptions = useMemo(
    () => themeSelectOptions(statusSets, themeChoice),
    [statusSets, themeChoice]
  );
  // Every spelling the collection uses, for the card's Theme picker. A new array only when the
  // themes change, so the memoised cards keep their props.
  const knownThemes = useMemo(() => collectThemes(activeSets).map((t) => t.theme), [activeSets]);
  const filteredSets = useMemo(() => {
    return filterSetsByTheme(statusSets, themeChoice).sort(compareSets(sortBy));
  }, [statusSets, themeChoice, sortBy]);

  // LT.DEALS: the global deal percentage (userSettings/{uid}, cached on the device; in memory in
  // Demo Mode), when each deal began on this device and the bell's deal entries. All of it works
  // on the sets as loaded: no read of its own.
  const {
    threshold: dealThreshold,
    setThreshold: setDealThreshold,
    error: dealThresholdError,
  } = useDealThreshold(backend, isDemoMode, uid);
  // A save the account refused after the Deals view was left (it shows the message itself).
  useEffect(() => {
    if (dealThresholdError && !showDeals) setActionError(dealThresholdError);
  }, [dealThresholdError, showDeals]);
  const dealWatch = useDealWatch(
    activeSets,
    priceSources,
    dealThreshold,
    !isDemoMode && !loading && !setsError ? uid : null
  );
  const dealCount = useMemo(
    () => countDeals(activeSets, priceSources, dealThreshold),
    [activeSets, priceSources, dealThreshold]
  );
  // The Deals view's lists, worked out only while it shows. The theme select there lists the
  // themes of the deals, so each count is what choosing it shows; the choice is the sets list's.
  const dealViewLists = useMemo(
    () =>
      showDeals
        ? dealLists(
            filterSetsByTheme(activeSets, themeChoice),
            priceSources,
            dealThreshold,
            dealWatch.since
          )
        : null,
    [showDeals, activeSets, themeChoice, priceSources, dealThreshold, dealWatch.since]
  );
  const dealThemeOptions = useMemo(
    () =>
      showDeals
        ? themeSelectOptions(
            dealLists(activeSets, priceSources, dealThreshold).deals.map((d) => d.set),
            themeChoice
          )
        : null,
    [showDeals, activeSets, priceSources, dealThreshold, themeChoice]
  );
  const dealBell = useMemo<DealBellEntry | undefined>(
    () =>
      isDemoMode
        ? undefined
        : {
            inbox: dealWatch.inbox,
            onReadAll: dealWatch.readAll,
            onReadOne: dealWatch.readOne,
            onOpen: openDeals,
          },
    [isDemoMode, dealWatch.inbox, dealWatch.readAll, dealWatch.readOne, openDeals]
  );
  // The phone's bottom bar in the Deals view lights no cell; a tap goes back to the sets on it.
  const chooseStatusFilter = useCallback((next: StatusFilter) => {
    setFilter(next);
    setView('sets');
  }, []);

  // The header set search (docs/proposals/lt-set-search, choice A). It searches
  // `activeSets` as loaded, so a keystroke costs no server call. Registries are
  // read only once the search is first used (`searchWanted`), and only where
  // they exist (Firebase). `searchFocus` tells one card to scroll to the middle
  // and flash; it is cleared after a few seconds so a card that remounts later
  // (a tab change) does not scroll again.
  const [searchWanted, setSearchWanted] = useState(false);
  const [searchCompact, setSearchCompact] = useState(false);
  const [searchFocus, setSearchFocus] = useState<SetCardFocus | null>(null);
  const [addHint, setAddHint] = useState<string | null>(null);
  const searchRegistries = useSearchRegistries(
    searchWanted,
    registriesAvailable ? (firebaseUser?.uid ?? null) : null,
    isDemoMode
  );
  useEffect(() => {
    if (!searchFocus) return;
    const timer = setTimeout(() => setSearchFocus(null), 5000);
    return () => clearTimeout(timer);
  }, [searchFocus]);
  const focusSearchedSet = useCallback((set: LegoSet, figureId?: string) => {
    // The card must be on screen: back to the sets, on its tab unless "All" shows it.
    setView('sets');
    setFilter((f) => (f === 'all' || f === set.status ? f : set.status));
    setSearchFocus({ setId: set.id, nonce: Date.now(), figureId });
  }, []);
  const openSearchedSet = useCallback((set: LegoSet) => focusSearchedSet(set), [focusSearchedSet]);
  const openSearchedChecklist = useCallback(
    (set: LegoSet, figureId: string) => focusSearchedSet(set, figureId),
    [focusSearchedSet]
  );
  const openSearchedRegistry = useCallback(
    (registryId: string) => {
      if (isDemoMode) {
        // Demo Mode's registry is the built-in public page, never the dialog.
        window.open(`/registry/${registryId}`, '_blank', 'noopener,noreferrer');
      } else if (registriesAvailable) {
        setShowGiftRegistry(true);
      } else {
        setShowRegistriesNeedFirebase(true);
      }
    },
    [isDemoMode, registriesAvailable]
  );
  // "Not added yet": open the add form with what was typed. A set number goes in
  // the field; a name cannot (the form takes the number), so say so above it.
  const addSearched = useCallback((num: string | null, query: string) => {
    setNewSetNumber(num ?? '');
    setAddHint(
      num ? null : `You searched for "${query}". The form takes the set number: type it here.`
    );
    setIsAdding(true);
  }, []);
  const handleSearchActive = useCallback(() => setSearchWanted(true), []);

  // Mirrors isBatchRefreshing for code that must not wait for a re-render: a
  // second refresh must not start in the gap before the state update lands.
  const isBatchRefreshingRef = useRef(false);

  // The local service (lt-prices) as the website's scraper: `delegate` hands a
  // refresh to it, and it works through the request (service/worker.ts).
  const { desktopOnline, checkDesktop, delegate } = useDesktopWorker(firebaseUser, isDemoMode);
  // Website through Drive: the refresh goes to the desktop as a refresh op instead.
  const desktopReachable = driveBackend ? isFresh(driveStatus) : desktopOnline;
  const delegateRefresh = useMemo(
    () => (driveBackend ? driveBackend.delegateRefresh : delegate),
    [driveBackend, delegate]
  );

  /**
   * Refreshes the details and the market prices of the sets in view (Update All),
   * or of `options.targets`. With `pricesOnly` the details, minifigure and image
   * steps are skipped: the refresh strip's Refresh now (LT.REFRESH-STRIP.429) runs
   * this same path over the planned sets, which reads nothing new from Firestore
   * (the sets are already loaded) and writes through the SDK, so it works where the
   * service's own full read of the account is refused (the free quota). Resolves
   * false if another refresh was already running or there is nothing to do.
   */
  const handleBatchRefresh = async (options: BatchRefreshOptions = {}): Promise<boolean> => {
    const pricesOnly = options.pricesOnly === true;
    const targets = options.targets ?? filteredSets;
    // A purchased set's market price is not read (needsPriceRefresh): the details
    // phase covers every target, the price phase only the sets still on the wishlist,
    // and a prices-only run has no details phase (batchRefreshPlan).
    const { priceTargets, detailTargets, delegated, runnable } = batchRefreshPlan(
      targets,
      pricesOnly
    );
    if (isBatchRefreshingRef.current || !runnable) return false;
    isBatchRefreshingRef.current = true;
    setIsBatchRefreshing(true);
    let release: (() => void) | undefined;

    try {
      // Website: hand the whole job to the local service on the PC that holds
      // the lease (service/worker.ts), or to a desktop copy over Drive, when one is running. It
      // reads the shops in its own browser, so no AI is spent, and the results
      // arrive through the live sets subscription. Gemini only if it can't.
      // With this PC's lookup service up, the page reads them itself through it.
      // `desktopReachable` is the heartbeat last read (at most 5 minutes old), so a "no" is read again at the click
      // (checkDesktop, Firestore only: Drive's status is its own): a PC that came online since is not missed.
      if (!localReader && (desktopReachable || (!driveBackend && (await checkDesktop())))) {
        setActiveOperation({
          setId: 'Bulk',
          message: `Refreshing ${delegated.length} sets on your PC (its own browser, no AI). This can take a while...`,
        });
        const outcome = await delegateRefresh(
          pricesOnly ? 'prices' : 'all',
          delegated.map((s) => s.id)
        );
        if (outcome === 'done') return true;
        if (outcome === 'failed')
          setActionError('Your PC could not finish the refresh, so Gemini is used instead.');
      }
      // Through Drive the results reach the desktop as one batch, sent when the run ends.
      release = driveBackend?.hold();

      const headers = {};
      // What this run has already written per set. targets is a snapshot from
      // before the run, so without this a name the details step just found
      // would still look like a placeholder when the price step fills gaps.
      const resolved = new Map<string, Partial<LegoSet>>();
      // Set when a route says the desktop browser did not start: every later
      // page would fail the same way, so the run stops there.
      let scraperDown: string | null = null;

      if (detailTargets.length > 0) setBatchProgress({ current: 0, total: detailTargets.length });
      // Track which sets already have an image (pre-existing or fetched in the
      // loop below) so the remaining gaps can be filled with a single
      // /api/batch-images call afterwards.
      const imagesResolved = new Set<string>();
      detailTargets.forEach((s) => {
        if (s.productImage) imagesResolved.add(s.setNumber);
      });
      for (let i = 0; i < detailTargets.length; i++) {
        setBatchProgress({ current: i + 1, total: detailTargets.length });
        const set = detailTargets[i];

        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }

        try {
          setActiveOperation({ setId: set.setNumber, message: 'Fetching Set Data & Image' });

          // skipTheme: the route reads Brickset for the theme only for a set that still has none.
          const legoRes = await lookupFetch(
            `/api/lego/${set.setNumber}${wantsTheme(set) ? '' : '?skipTheme=true'}`,
            { headers }
          );
          const down = await scraperFailureOf(legoRes);
          if (down) {
            scraperDown = down;
            break;
          }
          if (legoRes.status === 429) {
            setActionError(
              'Rate limit reached while fetching set info. Please wait a minute and try again.'
            );
            break; // stop lego info updates
          }
          if (legoRes.ok) {
            const legoData = await legoRes.json();
            if (legoData?.image) imagesResolved.add(set.setNumber);
            const updates = detailsRefreshWrites(set, legoData);
            if (updates) {
              if (wantsMinifigures(set, updates.name ?? '')) {
                setActiveOperation({ setId: set.setNumber, message: 'Fetching Minifigures' });
                const figures = await fetchSetFigures(set.setNumber, {
                  fetchImpl: lookupFetch,
                }).catch(() => null);
                if (figures && figures.length > 0) {
                  updates.minifigures = figures;
                  updates.minifiguresStatus = set.minifiguresStatus || {};
                }
              }

              await updateSet(set.id, updates);
              resolved.set(set.id, updates);
            }
          }
        } catch (e) {
          console.error('Batch update failed for set lego info', set.setNumber, e);
        }
      }

      // Gap-fill: any sets still without an image get one via a single batched
      // call (cheerio-first; misses go to Gemini on the web, the local browser
      // on desktop and through the local service).
      const setsMissingImage = detailTargets.filter((s) => !imagesResolved.has(s.setNumber));
      if (setsMissingImage.length > 0 && !scraperDown) {
        try {
          setActiveOperation({ setId: 'Bulk', message: 'Fetching Missing Images...' });
          const imgRes = await lookupFetch('/api/batch-images', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ setNumbers: setsMissingImage.map((s) => s.setNumber) }),
          });
          const imgDown = await scraperFailureOf(imgRes);
          if (imgDown) scraperDown = imgDown;
          else if (imgRes.ok) {
            const imageMap: Record<string, string> = await imgRes.json();
            // Parallel rather than one sequential write per set.
            await Promise.allSettled(
              setsMissingImage
                .filter((s) => imageMap[s.setNumber])
                .map((s) => {
                  resolved.set(s.id, {
                    ...resolved.get(s.id),
                    productImage: imageMap[s.setNumber],
                  });
                  return updateSet(s.id, { productImage: imageMap[s.setNumber] });
                })
            );
          }
        } catch (e) {
          console.error('Batch image gap-fill failed', e);
        }
      }

      // Batch market prices
      if (priceTargets.length > 0 && !scraperDown)
        try {
          setBatchProgress(null);
          setActiveOperation({
            setId: 'Bulk',
            // The local browser (desktop app or service) reads every shop page
            // one at a time, so a full refresh takes minutes rather than seconds.
            message: localReader
              ? `Reading market prices in the local browser for ${priceTargets.length} sets. This takes a few minutes...`
              : 'Fetching Market Prices via Gemini...',
          });
          const setNumbers = priceTargets.map((s) => s.setNumber);
          const marketRes = await lookupFetch(`/api/prices-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ setNumbers, sources: priceSources }),
          });
          const priceDown = await scraperFailureOf(marketRes);
          if (priceDown) {
            scraperDown = priceDown;
          } else if (marketRes.status === 429) {
            setActionError(
              'Rate limit reached while fetching market prices. Please wait a minute and try again.'
            );
          } else if (marketRes.ok) {
            const batchPrices = await marketRes.json();
            const today = new Date().toISOString().split('T')[0];

            // Collected and flushed in parallel below. Previously this awaited
            // updateSet then addPriceHistory one set at a time, so 50 sets meant
            // 100 sequential Firestore round-trips.
            const setUpdates: Promise<void>[] = [];
            const historyEntries: { setId: string; entry: PriceHistory }[] = [];

            // One run time for the whole run, and the run's first priced set always
            // carries it (priceRefreshWrites' stamp), so "the last run" stays
            // current when most sets are unchanged and are not written again
            // (LT.FIRESTORE-QUOTA.FIX-6): only a set whose price, shop, title,
            // image or Clubcard offer differs gets its document rewritten.
            const runNow = Date.now();
            let stamped = false;
            for (const set of priceTargets) {
              const marketPrices = batchPrices[set.setNumber];
              if (marketPrices) {
                const { setUpdate, historyEntry } = priceRefreshWrites(
                  { ...set, ...resolved.get(set.id) },
                  marketPrices,
                  priceSources,
                  today,
                  runNow,
                  // The website cannot read Tesco or alza.hu: it keeps the local browser's last quote.
                  set.marketPrices,
                  { stamp: !stamped }
                );
                stamped = true;
                if (setUpdate) setUpdates.push(updateSet(set.id, setUpdate));
                historyEntries.push({ setId: set.id, entry: historyEntry });
              }
            }

            // allSettled so one rejected write cannot abandon the rest. Firestore keeps a write the
            // server does not answer pending (offline, or the free quota used up) while the change is
            // already shown, so the wait ends after a while with a notice instead of a busy state with
            // no end (LT.FIRESTORE-QUOTA.FIX-8); the writes go on and are sent when Firebase answers.
            const results = await settleOrPending(
              Promise.allSettled([
                ...setUpdates,
                ...historyEntries.map((h) => addPriceHistory(h.setId, h.entry)),
              ])
            );
            if (results === 'pending') {
              setActionError(pendingWritesMessage(new Date(), navigator.language));
            } else {
              const failed = results.filter((r) => r.status === 'rejected').length;
              if (failed > 0) {
                console.error(`${failed} of ${results.length} price writes failed`);
                setActionError(`Saved prices for some sets, but ${failed} write(s) failed.`);
              }
            }
          }
        } catch (e) {
          console.error('Batch market prices failed', e);
          setActionError('Could not refresh market prices. Please try again.');
        }
      if (scraperDown) setActionError(scraperDown);
      return true;
    } finally {
      release?.();
      isBatchRefreshingRef.current = false;
      setIsBatchRefreshing(false);
      setBatchProgress(null);
      setActiveOperation(null);
    }
  };

  // Always points at the current handleBatchRefresh, so the quick action below
  // can call it without listing it as a dependency.
  const batchRefreshRef = useRef(handleBatchRefresh);
  useEffect(() => {
    batchRefreshRef.current = handleBatchRefresh;
  });

  // The refresh strip's Refresh now (LT.REFRESH-STRIP.429) runs Update All's own path over the planned sets,
  // prices only: the sets are already loaded here and the writes go through the SDK, which keeps them to send
  // later when Firestore is refusing (the free quota). The service's own refresh reads the whole account
  // from Firestore, which that refusal stops, so it is only the strip's way when this page has no planned sets.
  const [stripRun, setStripRun] = useState<PageRun | null>(null);
  const plannedToRefresh = useMemo(() => setsToPrice(activeSets), [activeSets]);
  const stripRefresh = useMemo<StripPageRefresh | undefined>(
    () =>
      isDemoMode || plannedToRefresh.length === 0
        ? undefined
        : {
            busy: isBatchRefreshing,
            last: stripRun,
            run: () => {
              void batchRefreshRef
                .current({ targets: plannedToRefresh, pricesOnly: true })
                .then((ran) => {
                  if (ran)
                    setStripRun({
                      finishedAt: new Date().toISOString(),
                      sets: plannedToRefresh.length,
                    });
                });
            },
          },
    [isDemoMode, plannedToRefresh, isBatchRefreshing, stripRun]
  );

  // A quick action on the installed app's icon (pwa.config.ts) opens the one
  // screen with a query (src/lib/quickAction.ts). It is read once, at the first
  // render, and the address cleaned so a reload does not run it again; it is
  // carried out when someone is signed in and the sets have loaded. Refreshing
  // prices waits for the planned filter to have taken effect.
  const quickAction = useRef<QuickAction | null | undefined>(undefined);
  if (quickAction.current === undefined) {
    quickAction.current = readQuickAction(window.location.search);
    if (quickAction.current) {
      window.history.replaceState(null, '', withoutQuickAction(window.location.href));
    }
  }
  const quickRefresh = useRef(false);
  const [showStorage, setShowStorage] = useState(false);
  // One window: an action chosen while the app is open (pwa-kit/launch, or the tray menu) waits here like the
  // first one, and runs once signed in. The tick makes the effects below look again when it arrives.
  const [quickTick, setQuickTick] = useState(0);
  useEffect(
    () =>
      watchQuickActions((action) => {
        quickAction.current = action;
        setQuickTick((n) => n + 1);
      }),
    []
  );
  useEffect(() => {
    const action = quickAction.current;
    if (action?.storage) {
      quickAction.current = null;
      setShowStorage(true);
      return;
    }
    // A magazine notification's click: the view shows at once (it needs no sets), and stays after a sign-in.
    if (action?.magazines) {
      quickAction.current = null;
      setView('magazines');
      return;
    }
    if (!action || !uid || loading) return;
    quickAction.current = null;
    // The other actions are about the sets.
    setView('sets');
    if (action.filter) setFilter(action.filter);
    if (action.add) {
      setAddHint(null);
      setIsAdding(true);
    }
    quickRefresh.current = action.refreshPrices;
  }, [uid, loading, quickTick]);
  useEffect(() => {
    if (!quickRefresh.current || filter !== 'planned' || loading) return;
    quickRefresh.current = false;
    if (filteredSets.length > 0) void batchRefreshRef.current();
  }, [filter, loading, filteredSets.length, quickTick]);

  // The local service's tray icon for the installed Chrome app: the desktop app's tray menu (Refresh prices now and
  // Settings... arrive as quick actions, Quit closes the window), a tooltip about this device's data, and the same
  // count as the app icon (the planned sets whose price dropped, 0 while it is not known).
  const online = useOnline();
  const onTrayAction = useCallback((url: string) => {
    let action: QuickAction | null;
    try {
      action = readQuickAction(new URL(url, window.location.href).search);
    } catch {
      return;
    }
    if (!action) return;
    quickAction.current = action;
    setQuickTick((n) => n + 1);
  }, []);
  const onTrayQuit = useCallback(() => window.close(), []);
  const trayHandlers = useMemo(
    () => ({ onQuickAction: onTrayAction, onQuit: onTrayQuit }),
    [onTrayAction, onTrayQuit]
  );
  useTrayService(
    !isDemoMode,
    priceDrops ?? 0,
    storageLine({
      signedIn: Boolean(user),
      loading,
      source,
      problem: firestoreHealth !== null,
      online,
      sets,
    }),
    trayHandlers
  );
  // There is no page scheduler: the daily 04:00 refresh runs in the local service (lt-prices, service/), and the
  // website refreshes only when asked, so an open tab never spends Gemini quota on its own.
  const formatPrice = (priceHuf: number) =>
    formatPriceUtil(priceHuf, displayCurrency, exchangeRates);

  const stats = useMemo(() => {
    const ordered = activeSets.filter((s) => s.status === 'ordered');

    const plannedTotal = activeSets.reduce(
      (acc, s) => acc + (s.legoPriceHuf || 0) * (s.quantity || 1),
      0
    );
    const orderedLegoRetail = ordered.reduce(
      (acc, s) => acc + (s.legoPriceHuf || 0) * (s.quantity || 1),
      0
    );
    const orderedTotal = ordered.reduce(
      (acc, s) => acc + (s.orderedPriceHuf || 0) * (s.quantity || 1),
      0
    );
    const savings = ordered.reduce((acc, s) => {
      if (s.legoPriceHuf && s.legoPriceHuf > 0 && typeof s.orderedPriceHuf === 'number') {
        return acc + (s.legoPriceHuf - s.orderedPriceHuf) * (s.quantity || 1);
      }
      return acc;
    }, 0);

    return { plannedTotal, orderedLegoRetail, orderedTotal, savings };
  }, [activeSets]);

  // Hoisted out of the SetCard JSX: as an inline arrow it was a fresh function
  // on every render, which defeated memoising SetCard entirely.
  // Demo Mode has no Firestore history to read; the demo sets get generated
  // readings instead, so the price-history chart has something to show.
  const priceHistoryFor = useCallback(
    async (id: string): Promise<PriceHistory[]> => {
      if (!isDemoMode) return getPriceHistory(id);
      const set = mockSets.find((s) => s.id === id);
      return set ? demoPriceHistory(set) : [];
    },
    [isDemoMode, mockSets, getPriceHistory]
  );

  const handleDeleteSet = useCallback(
    (id: string) => {
      if (isDemoMode) {
        setMockSets((prev) => prev.filter((s) => s.id !== id));
        return;
      }
      deleteSet(id).catch(() => {
        /* useSets surfaces the message via setsError */
      });
    },
    [isDemoMode, deleteSet]
  );

  // LT.SET-EDIT: the cards' one way to change a set (the same updateSet its other edits use). Demo
  // Mode edits the demo copy in memory only: the backend has no such set, and the demo must never
  // write anything.
  const updateCardSet = useCallback(
    async (id: string, updates: Partial<LegoSet>): Promise<void> => {
      if (isDemoMode) {
        setMockSets((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
        return;
      }
      await updateSet(id, updates);
    },
    [isDemoMode, updateSet]
  );

  // LT.DEALS: a card in the Deals view, the sets list's card with the deal chip always shown. Every
  // prop is the same stable value the list passes, so the memoised cards hold.
  const cardDelegate = !isDemoMode && !localReader ? delegateRefresh : undefined;
  const renderDealSet = useCallback(
    (set: LegoSet) => (
      <SetCard
        set={set}
        onUpdate={updateCardSet}
        onDelete={handleDeleteSet}
        delegateRefresh={cardDelegate}
        getPriceHistory={priceHistoryFor}
        onAddPriceHistory={addPriceHistory}
        priceSources={priceSources}
        displayCurrency={displayCurrency}
        exchangeRates={exchangeRates}
        readOnly={isDemoMode}
        onStatusUpdate={setActiveOperation}
        themes={knownThemes}
        dealThreshold={dealThreshold}
        showDealChip
      />
    ),
    [
      updateCardSet,
      handleDeleteSet,
      cardDelegate,
      priceHistoryFor,
      addPriceHistory,
      priceSources,
      displayCurrency,
      exchangeRates,
      isDemoMode,
      knownThemes,
      dealThreshold,
    ]
  );

  const handleAddSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSetNumber || searchingLego) return;

    // The busy state drives the spinner, the disabled inputs and the
    // "Fetching..." label in the add-set form. It was previously never set, so
    // all of that UI was unreachable and a slow addSet looked like a no-op.
    setSearchingLego(true);
    try {
      await addSet({
        setNumber: newSetNumber,
        name: `Lego Set ${newSetNumber}`,
        legoPriceHuf: 0,
        productImage: null,
        legoUrl: null,
        status: 'planned',
        priority: newPriority,
        isTemporary: false,
        releaseDate: null,
        hasFetchedLegoInfo: false,
      });
      setNewSetNumber('');
      setAddHint(null);
      setIsAdding(false);
      // Added from the magazines view: show the set where it now is.
      setView('sets');
    } catch (err) {
      console.error('Failed to add set', err);
      setActionError('Could not add that set. Please try again.');
    } finally {
      setSearchingLego(false);
    }
  };

  if (!user && !isDemoMode) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="lego-card p-8 max-w-md w-full text-center"
        >
          <div className="flex justify-center mb-6">
            <AppLogo size={80} className="drop-shadow-[4px_4px_0_rgba(0,0,0,1)]" />
          </div>
          <h1 className="text-4xl font-black text-lego-red uppercase tracking-tighter mb-2">
            Brick Tracker
          </h1>
          <p className="text-gray-500 font-bold mb-8 uppercase text-sm tracking-widest">
            Plan. Track. Save.
          </p>
          <div className="space-y-3">
            {signInError && (
              <div
                role="alert"
                className="bg-red-50 border-2 border-red-200 text-red-600 font-bold text-sm rounded-lg px-4 py-3 text-left"
              >
                {signInError}
              </div>
            )}
            <button
              onClick={() => void handleSignIn()}
              className="lego-button bg-lego-blue w-full flex items-center justify-center gap-3"
            >
              <LogIn size={20} /> Login with Google
            </button>
            <button
              onClick={() => setIsDemoMode(true)}
              className="w-full flex items-center justify-center gap-3 py-3 border-2 border-black rounded-lg font-black uppercase text-sm bg-white hover:bg-gray-50 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] active:shadow-none active:translate-x-[2px] active:translate-y-[2px] transition-all"
            >
              <Eye size={20} /> Try Demo Mode
            </button>
            {/* Built in, so it works on every deployment. This used to link a
                real registry on one site, which had since been deleted. */}
            <a
              href="/registry/demo"
              target="_blank"
              rel="noreferrer"
              className="w-full flex items-center justify-center gap-3 py-3 border-2 border-black rounded-lg font-black uppercase text-sm bg-lego-yellow text-black hover:brightness-95 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] active:shadow-none active:translate-x-[2px] active:translate-y-[2px] transition-all"
            >
              <Gift size={20} /> Check Demo Registry
            </a>
            <div className="pt-4 flex justify-center gap-6 text-center">
              <a
                href="https://zgyorkei.github.io/lego-tracker/"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-gray-500 hover:text-black hover:underline uppercase tracking-wider transition-colors inline-block"
              >
                How it works &amp; setup
              </a>
              <a
                href="https://github.com/zgyorkei/lego-tracker"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-gray-500 hover:text-black hover:underline uppercase tracking-wider transition-colors inline-block"
              >
                View on GitHub
              </a>
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-20">
      {!isDemoMode && (
        <DataSourceBanner
          choice={choice}
          firestoreHealth={firestoreHealth}
          firestoreBack={firestoreBack}
          firebase={firebaseAvailable}
          driveStatus={driveStatus}
          driveChecked={driveChecked}
          signingIn={signingInToDrive}
          onUseDesktop={() => void handleUseDesktop()}
          onSwitchBack={switchBack}
        />
      )}
      <header className="bg-lego-yellow border-b-4 border-black p-4 sticky top-0 z-50 shadow-md">
        <div className="max-w-6xl mx-auto flex justify-between items-center">
          {/* On a phone the search field takes the whole header while it is open
              (`searchCompact`), so the logo and the controls step aside. The logo
              never shrinks: the search field and the selects give way instead. */}
          <div
            className={`flex flex-none items-center gap-3 ${searchCompact ? 'max-lg:hidden' : ''}`}
          >
            <AppLogo size={40} className="flex-none drop-shadow-[2px_2px_0_rgba(0,0,0,1)]" />
            {/* Where the header is tight (below md, and between lg and xl) the logo stands for the name. */}
            <h1 className="text-2xl font-black uppercase tracking-tighter hidden md:block lg:hidden xl:block">
              Brick Tracker
            </h1>
          </div>

          <SetSearch
            sets={activeSets}
            registries={searchRegistries}
            compact={searchCompact}
            onCompactChange={setSearchCompact}
            onActive={handleSearchActive}
            formatPrice={formatPrice}
            onOpenSet={openSearchedSet}
            onOpenChecklist={openSearchedChecklist}
            onOpenRegistry={openSearchedRegistry}
            onAdd={addSearched}
          />

          <div
            className={`flex min-w-0 items-center gap-1.5 sm:gap-4 ${searchCompact ? 'max-lg:hidden' : ''}`}
          >
            <div className="flex flex-none items-center gap-2">
              <label htmlFor="display-currency" className="sr-only">
                Display currency
              </label>
              <select
                id="display-currency"
                value={displayCurrency}
                onChange={(e) => {
                  setDisplayCurrency(e.target.value);
                  writeStored('legoDisplayCurrency', e.target.value);
                }}
                className="px-2 py-1.5 bg-gray-100 border-2 border-black rounded font-black text-[10px] uppercase cursor-pointer outline-none hover:bg-gray-200 transition-colors"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            {canChoose && !isDemoMode && (
              <div className="flex min-w-0 items-center gap-2">
                <label htmlFor="data-source" className="sr-only">
                  Where your sets come from on this device
                </label>
                <select
                  id="data-source"
                  value={preference}
                  title="Where your sets come from on this device"
                  onChange={(e) => {
                    const next = e.target.value as SourcePreference;
                    setPreference(next);
                    writeSourcePreference(next);
                  }}
                  className="min-w-0 max-w-full truncate px-2 py-1.5 bg-gray-100 border-2 border-black rounded font-black text-[10px] uppercase cursor-pointer outline-none hover:bg-gray-200 transition-colors"
                >
                  <option value="auto">Data: Auto</option>
                  <option value="firebase">Data: Firebase</option>
                  <option value="desktop">Data: Desktop copy</option>
                </select>
              </div>
            )}
            <button
              onClick={() => setShowPriceSourcesSetting(true)}
              aria-label="Price sources"
              title="Price sources"
              className="flex-none px-3 py-1.5 bg-black text-white rounded font-black text-[10px] uppercase flex items-center gap-2 hover:bg-gray-800 transition-colors"
            >
              <ShoppingBag size={14} /> <span className="hidden sm:inline">Sources</span>
            </button>
            <button
              onClick={showMagazines ? closeMagazines : openMagazines}
              aria-label="Magazines"
              aria-pressed={showMagazines}
              title="LEGO magazines"
              className={`flex-none px-3 py-1.5 text-white rounded font-black text-[10px] uppercase flex items-center gap-2 transition-colors ${showMagazines ? 'bg-lego-red hover:bg-red-700' : 'bg-black hover:bg-gray-800'}`}
            >
              <BookOpen size={14} /> <span className="hidden sm:inline">Magazines</span>
            </button>
            {/* LT.DEALS: the red Deals button with the number of planned sets that are deals now. */}
            <button
              onClick={showDeals ? closeDeals : openDeals}
              aria-label={`Deals, ${dealCount} now`}
              aria-pressed={showDeals}
              title="Deals: planned sets at least your percentage below lego.com"
              className={`flex-none px-3 py-1.5 text-white rounded font-black text-[10px] uppercase flex items-center gap-2 transition-colors bg-lego-red hover:bg-red-700 ${showDeals ? 'ring-2 ring-black ring-offset-1' : ''}`}
            >
              <Tag size={14} /> <span className="hidden sm:inline">Deals</span>
              <span className="min-w-4 px-1 rounded-full bg-white text-lego-red text-[10px] leading-4 text-center">
                {dealCount}
              </span>
            </button>
            {(!isDemoMode || magazineBell) && (
              <RetiringBell
                inbox={isDemoMode ? NO_NOTICES : retiring.inbox}
                onReadAll={isDemoMode ? noop : retiring.readAll}
                onReadOne={isDemoMode ? noop : retiring.readOne}
                magazines={magazineBell}
                deals={dealBell}
              />
            )}
            {isDemoMode ? (
              <button
                onClick={() => setIsDemoMode(false)}
                aria-label="Exit Demo"
                title="Exit Demo"
                className="flex-none p-2 hover:bg-black/5 rounded-full transition-colors flex items-center gap-2 font-black text-xs uppercase"
              >
                <span className="hidden sm:inline text-red-600">Exit Demo</span>
                <LogOutIcon size={20} className="text-red-600" />
              </button>
            ) : (
              <button
                onClick={() => void handleSignOut()}
                aria-label="Sign out"
                title="Sign out"
                className="flex-none p-2 hover:bg-black/5 rounded-full transition-colors flex items-center gap-2 font-black text-xs uppercase"
              >
                {/* A very long first name is cut (with ...) rather than pushing the controls. */}
                <span className="hidden sm:block max-w-[6rem] lg:max-w-[9rem] truncate">
                  {user?.displayName?.split(' ')[0]}
                </span>
                <LogOutIcon size={20} className="flex-none" />
              </button>
            )}
          </div>
        </div>
      </header>
      {!isDemoMode && (
        <RetiringToast
          toasts={retiring.toasts}
          onDismiss={retiring.dismissToast}
          onOpen={retiring.readOne}
        />
      )}

      {/* Below 768 px the bottom filter bar covers the foot of the window (the Magazines view has
          no filter, so no bar): the last card stays clear of it. */}
      <main
        className={`max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 ${showMagazines ? '' : 'max-md:pb-[calc(6rem+env(safe-area-inset-bottom))]'}`}
      >
        {isDemoMode && (
          <div
            role="status"
            className="mb-6 bg-white border-2 border-black rounded-lg px-4 py-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-sm font-bold text-gray-700">
              <span className="font-black uppercase text-lego-red mr-2">Demo</span>
              Sample sets with made-up prices. Look around freely: nothing is saved, and no prices
              are fetched.
            </p>
            <button
              onClick={() => setIsDemoMode(false)}
              className="shrink-0 px-3 py-1.5 bg-lego-blue text-white border-2 border-black rounded font-black text-xs uppercase"
            >
              Sign in to track your own
            </button>
          </div>
        )}
        {showMagazines ? (
          <MagazinesView
            magazines={magazines}
            displayCurrency={displayCurrency}
            exchangeRates={exchangeRates}
            onBack={closeMagazines}
          />
        ) : showDeals && dealViewLists && dealThemeOptions ? (
          <DealsView
            lists={dealViewLists}
            threshold={dealThreshold}
            onThreshold={setDealThreshold}
            thresholdError={dealThresholdError}
            themeChoice={themeChoice}
            onThemeChoice={setThemeFilter}
            themeOptions={dealThemeOptions}
            loading={loading}
            readOnly={isDemoMode}
            priceSources={priceSources}
            onUpdate={updateSet}
            formatPrice={formatPrice}
            renderSet={renderDealSet}
            onBack={closeDeals}
          />
        ) : (
          <>
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4">
              <div className="flex flex-wrap items-center gap-4">
                {/* On a phone (below 768 px) the filter is the bar fixed to the foot of the
                    window instead (StatusFilterBottomBar, below); here only from md up. */}
                <StatusFilterSwitch filter={filter} onChange={setFilter} />

                <select
                  aria-label="Sort sets by"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="px-3 py-2 text-xs font-black uppercase rounded-lg border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] bg-white cursor-pointer hover:bg-gray-50 focus:outline-none max-md:flex-1 max-md:min-w-[9rem]"
                >
                  <option value="date-desc">Date (Newest)</option>
                  <option value="date-asc">Date (Oldest)</option>
                  <option value="priority-desc">Priority (High to Low)</option>
                  <option value="priority-asc">Priority (Low to High)</option>
                  <option value="name-asc">Name (A-Z)</option>
                  <option value="name-desc">Name (Z-A)</option>
                  <option value="set-asc">Set No (Low to High)</option>
                  <option value="set-desc">Set No (High to Low)</option>
                </select>

                {/* LT.THEME-FILTER: narrows the list to one LEGO theme (user's pick A, a select
                    like the sort one). Counts follow the status filter. Hidden while no set has
                    a theme and none is chosen, so a collection not yet filled in shows no empty
                    menu. */}
                {(themeOptions.themes.length > 0 || themeChoice !== ALL_THEMES) && (
                  <select
                    aria-label="Filter by theme"
                    value={themeChoice}
                    onChange={(e) => setThemeFilter(e.target.value)}
                    className="px-3 py-2 text-xs font-black uppercase rounded-lg border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] bg-white cursor-pointer hover:bg-gray-50 focus:outline-none max-w-full max-md:flex-1 max-md:min-w-[9rem]"
                  >
                    <option value={ALL_THEMES}>All themes</option>
                    {themeOptions.themes.map((t) => (
                      <option key={t.theme} value={t.theme}>
                        {themeOptionLabel(t)}
                      </option>
                    ))}
                    {(themeOptions.withoutTheme > 0 || themeChoice === NO_THEME) && (
                      <option value={NO_THEME}>No theme yet ({themeOptions.withoutTheme})</option>
                    )}
                  </select>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-4 shrink-0 sm:ml-auto mt-4 sm:mt-0 w-full sm:w-auto">
                {filter === 'planned' && (
                  <button
                    onClick={() =>
                      registriesAvailable
                        ? setShowGiftRegistry(true)
                        : setShowRegistriesNeedFirebase(true)
                    }
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 bg-white border-2 border-black px-4 py-1.5 rounded-lg font-black uppercase text-xs shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-[4px] hover:translate-y-[4px] transition-all"
                    title="Gift Registry"
                    aria-label="Gift Registry"
                  >
                    <Gift size={14} /> <span>Gift Registry</span>
                  </button>
                )}
                {filter === 'planned' && !isDemoMode && source !== 'drive' && (
                  <button
                    onClick={() => setShowPlannedList(true)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 bg-white border-2 border-black px-4 py-1.5 rounded-lg font-black uppercase text-xs shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-[4px] hover:translate-y-[4px] transition-all"
                    title="Planned Sets API"
                    aria-label="Planned Sets API"
                  >
                    <Webhook size={14} /> <span>API</span>
                  </button>
                )}
                {filter !== 'ordered' && filteredSets.length > 0 && (
                  <div className="flex-1 sm:flex-none flex items-center w-full sm:w-auto">
                    {isBatchRefreshing && batchProgress ? (
                      <div className="flex-1 sm:w-48 flex items-center gap-2 bg-gray-100 border-2 border-black p-1.5 rounded-lg shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                        <Loader2 size={16} className="animate-spin text-lego-blue" />
                        <div className="flex-1 bg-gray-300 h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-lego-blue h-full transition-all duration-300"
                            style={{
                              width: `${(batchProgress.current / batchProgress.total) * 100}%`,
                            }}
                          />
                        </div>
                        <span className="text-[10px] font-black uppercase whitespace-nowrap">
                          {batchProgress.current} / {batchProgress.total}
                        </span>
                      </div>
                    ) : (
                      <button
                        onClick={() => handleBatchRefresh()}
                        disabled={isBatchRefreshing || isDemoMode}
                        className="group w-full sm:w-auto flex items-center justify-center gap-2 bg-white border-2 border-black px-4 py-1.5 rounded-lg font-black uppercase text-xs shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-[4px] hover:translate-y-[4px] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {(() => {
                          const lastUpdatedTime = filteredSets.reduce(
                            (max, s) => Math.max(max, s.lastPricesRefreshTime || 0),
                            0
                          );
                          const lastUpdatedStr =
                            lastUpdatedTime > 0
                              ? new Date(lastUpdatedTime).toLocaleString('hu-HU', {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : 'Never';

                          return (
                            <>
                              <RefreshCcw size={14} className="group-hover:animate-spin-once" />
                              {/* Both labels share one grid cell and only their
                                 visibility toggles, so the button keeps the width
                                 of the longer one. Swapping them with display:none
                                 resized the button on hover and made it jump. */}
                              <span className="grid">
                                <span className="col-start-1 row-start-1 invisible group-hover:visible text-center whitespace-nowrap">
                                  Update All
                                </span>
                                <span className="col-start-1 row-start-1 group-hover:invisible text-center whitespace-nowrap">
                                  Updated: {lastUpdatedStr}
                                </span>
                              </span>
                            </>
                          );
                        })()}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            {refreshServiceOn && (
              <ServiceRefreshPanel
                service={refreshService}
                uid={firebaseUser?.uid ?? null}
                pageRefresh={stripRefresh}
              />
            )}

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              <div className="bg-white border-4 border-lego-yellow p-4 rounded-lg shadow-xl">
                <p className="text-xs font-black uppercase opacity-50 mb-1">Planned</p>
                <p className="text-xl font-black truncate">
                  {formatPrice(stats.orderedLegoRetail)} / {formatPrice(stats.plannedTotal)}
                </p>
              </div>
              <div className="bg-white border-4 border-green-500 p-4 rounded-lg shadow-xl">
                <p className="text-xs font-black uppercase opacity-50 mb-1">Purchased</p>
                <p className="text-xl font-black truncate flex items-center gap-1">
                  {formatPrice(stats.orderedTotal)}{' '}
                  <span
                    className={`font-bold ml-1 text-sm ${stats.savings < 0 ? 'text-red-500' : 'text-green-600'}`}
                  >
                    ({formatPrice(stats.savings)})
                  </span>
                </p>
              </div>
            </div>

            {loading ? (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ repeat: Infinity, duration: 2, ease: 'linear' }}
                  className="w-12 h-12 border-4 border-lego-blue border-t-transparent rounded-lg"
                />
                <p className="font-black uppercase text-gray-400 animate-pulse tracking-widest text-sm">
                  Building bricks...
                </p>
              </div>
            ) : (
              <div className="columns-1 md:columns-2 gap-6">
                <AnimatePresence mode="popLayout">
                  {filteredSets.map((set) => (
                    <div key={set.id} className="break-inside-avoid mb-6">
                      <SetCard
                        set={set}
                        onUpdate={updateCardSet}
                        onDelete={handleDeleteSet}
                        // Website only: hand the card's refreshes to the desktop
                        // app when it runs, unless this PC's lookup service reads
                        // them here. Stable identity, so the memo holds.
                        delegateRefresh={!isDemoMode && !localReader ? delegateRefresh : undefined}
                        getPriceHistory={priceHistoryFor}
                        onAddPriceHistory={addPriceHistory}
                        priceSources={priceSources}
                        displayCurrency={displayCurrency}
                        exchangeRates={exchangeRates}
                        readOnly={isDemoMode}
                        onStatusUpdate={setActiveOperation}
                        themes={knownThemes}
                        dealThreshold={dealThreshold}
                        focus={searchFocus && searchFocus.setId === set.id ? searchFocus : null}
                      />
                    </div>
                  ))}
                </AnimatePresence>
              </div>
            )}

            {/* A load failure used to fall through to the empty state below, so a
              permissions or connectivity problem was indistinguishable from
              genuinely having no sets. */}
            {!loading && setsError && filteredSets.length === 0 && (
              <div
                role="alert"
                className="flex flex-col items-center justify-center py-20 bg-red-50 border-4 border-dashed border-red-200 rounded-2xl"
              >
                <AlertTriangle size={48} className="text-red-400 mb-4" />
                <p className="text-red-500 font-black uppercase tracking-widest text-center px-4">
                  Could not load your sets
                </p>
                <p className="text-red-400 font-bold text-sm mt-2 text-center px-4">{setsError}</p>
              </div>
            )}

            {!loading && !setsError && filteredSets.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20 bg-gray-50 border-4 border-dashed border-gray-200 rounded-2xl">
                <ShoppingBag size={48} className="text-gray-300 mb-4" />
                <p className="text-gray-400 font-black uppercase tracking-widest">
                  No sets found in this category
                </p>
              </div>
            )}
          </>
        )}
        <LiveBuildMarker />
      </main>

      {/* Replaces the blocking window.alert() calls that previously served as
          the error UI: non-modal, announced to screen readers, dismissible. */}
      <AnimatePresence>
        {actionError && (
          <motion.div
            role="alert"
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className="fixed bottom-24 max-md:bottom-[calc(9rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 bg-red-600 text-white px-6 py-4 rounded-xl shadow-2xl z-50 flex items-center gap-4 min-w-[320px] max-w-[90vw]"
          >
            <AlertTriangle className="shrink-0" size={24} />
            <p className="flex-1 font-bold text-sm leading-tight">{actionError}</p>
            <button
              title="Dismiss error"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="shrink-0 hover:bg-red-700 rounded p-1 transition-colors"
            >
              <X size={18} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeOperation && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className="fixed bottom-6 max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 bg-black/90 text-white px-6 py-4 rounded-xl shadow-2xl z-50 flex items-center gap-4 min-w-[320px] max-w-[90vw]"
          >
            <RefreshCw className="animate-spin text-lego-blue shrink-0" size={24} />
            <div className="flex-1 min-w-0">
              <div className="font-mono text-xs text-gray-400 font-bold uppercase tracking-widest break-words truncate">
                Set #{activeOperation.setId}
              </div>
              <div className="font-black text-sm break-words leading-tight">
                {activeOperation.message}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* The All / Planned / Purchased filter as a bar fixed to the foot of the window, on a phone
          only (below 768 px, like SmakMal's tab bar); the Magazines view has no filter. */}
      {!showMagazines && (
        <StatusFilterBottomBar
          filter={showDeals ? null : filter}
          onChange={showDeals ? chooseStatusFilter : setFilter}
        />
      )}

      <button
        onClick={() => {
          setAddHint(null);
          setIsAdding(true);
        }}
        className="fixed bottom-6 max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-6 z-50 w-12 h-12 bg-lego-red text-white border-2 border-black rounded-full shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex items-center justify-center hover:bg-red-600 hover:-translate-y-1 hover:shadow-[4px_6px_0px_0px_rgba(0,0,0,1)] active:shadow-[1px_1px_0px_0px_rgba(0,0,0,1)] active:translate-x-[2px] active:translate-y-[2px] transition-all"
        title="Add New Set"
        aria-label="Add New Set"
      >
        <Plus size={24} />
      </button>

      {showStorage && (
        <WebStorageDialog
          onClose={() => setShowStorage(false)}
          signedIn={Boolean(user)}
          source={source}
          projectId={source === 'firestore' ? (firebaseConfig?.projectId ?? null) : null}
          problem={firestoreHealth ? stepsFor(firestoreHealth.kind).title : null}
          switched={choice.switched}
          online={online}
          sets={sets}
          canChoose={canChoose && !isDemoMode}
          preference={preference}
          onPreference={(next) => {
            setPreference(next);
            writeSourcePreference(next);
          }}
        />
      )}

      <AnimatePresence>
        {showPriceSourcesSetting && (
          <Modal onClose={() => setShowPriceSourcesSetting(false)} label="Price sources">
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="bg-white w-full max-w-lg border-4 border-black p-6 rounded-2xl relative z-10 shadow-2xl flex flex-col max-h-[90vh]"
            >
              <h2 className="text-2xl font-black uppercase mb-2 flex items-center gap-2">
                <ShoppingBag className="text-lego-blue" />
                Price Sources
              </h2>
              <p className="text-sm font-bold text-gray-600 mb-6">
                Configure websites to search for market prices. Use <code>{'{setNumber}'}</code> in
                the URL template where the Lego set number should go.{' '}
                {localReader === 'service'
                  ? 'The local service on this PC reads these pages with its own browser. Teach a new shop once, and it is remembered on every device.'
                  : 'Gemini will scrape these URLs.'}
              </p>
              {priceSourcesError && (
                <div
                  role="alert"
                  className="mb-4 bg-red-50 border-2 border-red-200 text-red-600 font-bold text-sm rounded-lg px-4 py-3"
                >
                  {priceSourcesError}
                </div>
              )}

              <div className="overflow-y-auto space-y-4 mb-4 pr-2">
                {priceSources.map((source, index) => {
                  const isPermanent = PERMANENT_SOURCE_IDS.includes(source.id);
                  // kocka.hu and the like are read by the server's own lookups:
                  // their fields are fixed and they are not taught, but they can
                  // be removed.
                  const isBuiltInLookup = builtInLookupOf(source) !== null;
                  const lockEdit = isDemoMode || isPermanent || isBuiltInLookup;
                  return (
                    // Keyed by id, not index: deleting a source mid-list used to
                    // re-key the survivors, so React reused the wrong DOM nodes
                    // and input state jumped to the neighbouring row.
                    <div
                      key={source.id}
                      className="bg-gray-50 border-2 border-black p-4 rounded-lg relative group"
                    >
                      {isPermanent && (
                        <span className="absolute top-2 right-2 text-[9px] font-black uppercase tracking-wider text-gray-400 pointer-events-none">
                          Permanent
                        </span>
                      )}
                      {!isDemoMode && !isPermanent && (
                        <button
                          onClick={() => {
                            const newSources = [...priceSources];
                            newSources.splice(index, 1);
                            savePriceSources(newSources);
                          }}
                          aria-label={`Remove ${source.name || 'this source'}`}
                          title={`Remove ${source.name || 'this source'}`}
                          className="absolute top-2 right-2 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <X size={16} />
                        </button>
                      )}
                      <div className="grid grid-cols-2 gap-2 mb-2">
                        <div>
                          <label
                            htmlFor={`src-${source.id}-id`}
                            className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                          >
                            ID (Short name)
                          </label>
                          <SourceIdInput
                            inputId={`src-${source.id}-id`}
                            id={source.id}
                            disabled={lockEdit}
                            taken={priceSources.filter((_, i) => i !== index).map((s) => s.id)}
                            onCommit={(value) =>
                              savePriceSources(
                                priceSources.map((s, i) => (i === index ? { ...s, id: value } : s))
                              )
                            }
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`src-${source.id}-name`}
                            className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                          >
                            Display Name
                          </label>
                          <input
                            id={`src-${source.id}-name`}
                            type="text"
                            disabled={lockEdit}
                            value={source.name}
                            onChange={(e) => {
                              const value = e.target.value;
                              savePriceSources(
                                priceSources.map((s, i) =>
                                  i === index ? { ...s, name: value } : s
                                )
                              );
                            }}
                            className="w-full bg-white border border-black p-2 rounded text-sm font-bold disabled:bg-gray-100 disabled:text-gray-500"
                          />
                        </div>
                      </div>
                      <div className="mb-2">
                        <label
                          htmlFor={`src-${source.id}-url`}
                          className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                        >
                          URL Template
                        </label>
                        <input
                          id={`src-${source.id}-url`}
                          type="text"
                          disabled={lockEdit}
                          value={source.urlTemplate}
                          onChange={(e) => {
                            const urlTemplate = e.target.value;
                            savePriceSources(
                              priceSources.map((s, i) =>
                                i === index ? withUrlTemplate(s, urlTemplate) : s
                              )
                            );
                          }}
                          className="w-full bg-white border border-black p-2 rounded text-sm font-mono disabled:bg-gray-100 disabled:text-gray-500"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor={`src-${source.id}-currency`}
                            className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                          >
                            Currency
                          </label>
                          <select
                            id={`src-${source.id}-currency`}
                            value={source.currency}
                            disabled={lockEdit}
                            onChange={(e) => {
                              if (!isSupportedCurrency(e.target.value)) return;
                              const currency = e.target.value;
                              // Replace the entry rather than mutating it: the
                              // array spread is shallow, so assigning through
                              // it edited the object still held in state.
                              savePriceSources(
                                priceSources.map((s, i) => (i === index ? { ...s, currency } : s))
                              );
                            }}
                            className="w-full bg-white border border-black p-2 rounded text-sm font-bold disabled:bg-gray-100 disabled:text-gray-500"
                          >
                            {SUPPORTED_CURRENCIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor={`src-${source.id}-color`}
                            className="block text-[10px] font-black uppercase text-gray-500 mb-1"
                          >
                            Chart Color
                          </label>
                          <div className="flex gap-2">
                            <input
                              id={`src-${source.id}-color`}
                              type="color"
                              disabled={isDemoMode || isPermanent}
                              value={source.color}
                              onChange={(e) => {
                                const color = e.target.value;
                                savePriceSources(
                                  priceSources.map((s, i) => (i === index ? { ...s, color } : s))
                                );
                              }}
                              className="h-9 w-12 cursor-pointer border border-black rounded disabled:opacity-50"
                            />
                            <input
                              type="text"
                              value={source.color}
                              readOnly
                              className="w-full bg-gray-100 border border-black p-2 rounded text-sm font-mono text-gray-500"
                            />
                          </div>
                        </div>
                      </div>
                      {isBuiltInLookup && !isPermanent && (
                        <p className="mt-2 text-[10px] font-bold text-gray-500">
                          Built-in lookup: prices come from the shop&apos;s own search, so this
                          source needs no teaching.
                          {isDesktopOnlySource(source) &&
                            ` Only a local browser can read this shop (the local service behind the Chrome app, or the desktop app); the website shows the price it last found${builtInLookupOf(source) === 'tesco' ? ', with any Clubcard price beside the regular one' : ''}.`}
                        </p>
                      )}
                      {localReader && !isPermanent && !isBuiltInLookup && (
                        <TeachSourcePanel
                          source={source}
                          sampleSetNumbers={teachSamples}
                          geminiMissing={localReader === 'service' && serviceGemini === false}
                          onSave={(recipe) =>
                            savePriceSources(
                              priceSources.map((s) =>
                                s.id === source.id ? { ...s, scraper: recipe } : s
                              )
                            )
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 15 matches MAX_SOURCES on the server and the userSettings rule. */}
              {!isDemoMode && priceSources.length < 15 && (
                <button
                  onClick={() => {
                    const newId = `source-${Date.now()}`;
                    const randomColor =
                      '#' +
                      Math.floor(Math.random() * 16777215)
                        .toString(16)
                        .padStart(6, '0');
                    savePriceSources([
                      ...priceSources,
                      {
                        id: newId,
                        name: 'New Source',
                        urlTemplate: 'https://example.com/search?q={setNumber}',
                        currency: 'EUR',
                        color: randomColor,
                      },
                    ]);
                  }}
                  className="w-full py-3 mb-4 font-black uppercase text-sm border-2 border-dashed border-gray-400 text-gray-500 rounded-lg hover:bg-gray-50 hover:text-gray-900 transition-colors flex items-center justify-center gap-2"
                >
                  <Plus size={16} /> Add Price Source
                </button>
              )}

              <div className="mt-auto pt-2 grid grid-cols-2 gap-3 border-t-2 border-gray-100">
                <button
                  onClick={() => !isDemoMode && savePriceSources(DEFAULT_PRICE_SOURCES)}
                  disabled={isDemoMode}
                  className="py-3 font-black uppercase text-[10px] text-gray-500 hover:text-gray-900 transition-colors underline text-left disabled:opacity-50 disabled:no-underline"
                >
                  Reset Defaults
                </button>
                <button
                  onClick={() => setShowPriceSourcesSetting(false)}
                  className="py-3 font-black uppercase text-sm bg-lego-blue text-white border-2 border-black rounded-lg shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] active:shadow-none active:translate-x-[2px] active:translate-y-[2px] transition-all"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </Modal>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showRegistriesNeedFirebase && (
          <Modal
            onClose={() => setShowRegistriesNeedFirebase(false)}
            label="Gift registries need Firebase"
            className="w-full max-w-md"
          >
            <div className="bg-white border-4 border-black rounded-xl p-6 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
              <h2 className="text-xl font-black uppercase mb-3">Gift registries need Firebase</h2>
              <p className="text-sm text-gray-700 mb-4">
                A registry link is opened by other people on your website, which reads it from
                Firestore.{' '}
                {canChoose
                  ? "This page shows your desktop's copy through Google Drive, which has no registries. Choose Data: Firebase to use them."
                  : "This website reads your desktop's copy through Google Drive and has no Firebase project, so there is nowhere to publish one."}
              </p>
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowRegistriesNeedFirebase(false)}
                  className="px-4 py-2 border-2 border-black rounded font-black uppercase text-xs bg-white"
                >
                  Close
                </button>
              </div>
            </div>
          </Modal>
        )}
        {showGiftRegistry && (
          <GiftRegistryDialog
            user={user ?? null}
            onClose={() => setShowGiftRegistry(false)}
            plannedSets={activeSets.filter((s) => s.status === 'planned')}
            priceSources={priceSources}
            exchangeRates={exchangeRates}
            displayCurrency={displayCurrency}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPlannedList && (
          <PlannedListDialog onClose={() => setShowPlannedList(false)} state={plannedList} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAdding && (
          // Backdrop dismissal is suppressed mid-submit so an accidental click
          // cannot close the form while the set is being created.
          <Modal
            onClose={() => !searchingLego && setIsAdding(false)}
            label="Add a new set"
            closeOnBackdrop={!searchingLego}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="bg-white w-full max-w-md border-4 border-black p-6 rounded-2xl relative z-10 shadow-2xl"
            >
              <h2 className="text-2xl font-black uppercase mb-6 flex items-center gap-2">
                <Package className="text-lego-red" />
                Add New Lego Set
              </h2>

              <form onSubmit={handleAddSet} className="space-y-6">
                <div>
                  <label
                    htmlFor="new-set-number"
                    className="block text-[10px] font-black uppercase text-gray-500 mb-1 ml-1 tracking-widest"
                  >
                    Set Number
                  </label>
                  <div className="relative">
                    <input
                      id="new-set-number"
                      type="text"
                      required
                      placeholder="e.g. 10305"
                      disabled={searchingLego}
                      value={newSetNumber}
                      onChange={(e) => setNewSetNumber(e.target.value)}
                      className="w-full bg-gray-100 border-2 border-black p-3 rounded-lg font-bold placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-lego-yellow transition-all"
                    />
                    {searchingLego && (
                      <div className="absolute right-3 top-3">
                        <motion.div
                          animate={{ rotate: 360 }}
                          transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}
                          className="w-5 h-5 border-2 border-lego-blue border-t-transparent rounded-full"
                        />
                      </div>
                    )}
                  </div>
                  {addHint && (
                    <p className="mt-2 ml-1 text-xs font-bold text-gray-600">{addHint}</p>
                  )}
                </div>

                <div>
                  <span className="block text-[10px] font-black uppercase text-gray-500 mb-1 ml-1 tracking-widest">
                    Priority
                  </span>
                  <PriorityPicker
                    value={newPriority}
                    onChange={setNewPriority}
                    disabled={searchingLego}
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    disabled={searchingLego}
                    onClick={() => {
                      setIsAdding(false);
                    }}
                    className="flex-1 py-3 font-black uppercase text-sm border-2 border-black rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={searchingLego || isDemoMode}
                    className="flex-1 py-3 font-black uppercase text-sm bg-lego-blue text-white border-2 border-black rounded-lg shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] active:shadow-none active:translate-x-[2px] active:translate-y-[2px] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {searchingLego ? 'Fetching...' : 'Track Set'}
                  </button>
                </div>
              </form>
            </motion.div>
          </Modal>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showThemeSelector && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="fixed bottom-40 max-md:bottom-[calc(12.5rem+env(safe-area-inset-bottom))] right-6 bg-white p-4 rounded-xl shadow-2xl border-4 border-black z-50 flex flex-col gap-2 min-w-[200px]"
          >
            <div className="flex justify-between items-center mb-2 border-b-2 border-gray-100 pb-2">
              <span className="font-black uppercase text-sm">Looks</span>
              <button
                title="Close looks"
                onClick={() => setShowThemeSelector(false)}
                aria-label="Close looks"
                className="text-gray-400 hover:text-gray-900"
              >
                <X size={16} />
              </button>
            </div>
            {AVAILABLE_THEMES.map((theme) => (
              <button
                key={theme.id}
                onClick={() => {
                  setCurrentTheme(theme.id);
                  setShowThemeSelector(false);
                }}
                className={`text-left px-3 py-2 rounded-lg font-bold text-sm uppercase tracking-wider transition-colors ${currentTheme === theme.id ? 'bg-lego-yellow text-black' : 'hover:bg-gray-100 text-gray-600'}`}
              >
                {theme.name}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <button
        onClick={() => setShowThemeSelector(!showThemeSelector)}
        className="fixed bottom-24 max-md:bottom-[calc(9rem+env(safe-area-inset-bottom))] right-6 bg-white text-lego-blue w-12 h-12 flex items-center justify-center shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] border-2 border-black transition-transform hover:scale-110 hover:-rotate-12 z-40 rounded-full"
        title="Looks"
        aria-label="Looks"
      >
        <Palette size={24} className="animate-pulse" />
      </button>
    </div>
  );
}
