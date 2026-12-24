import { useEffect, useState } from 'react';
import { compareBuilds, shortCommit } from '../../lib/buildInfo';
import { BUILD, BUILD_LABEL, fetchServerBuild } from '../lib/build';

/**
 * The build marker (LT.REFRESH-STRIP.429): which commit this window's bundle was built from, so
 * the deployed website or the installed Chrome app can be checked against origin/main. When the
 * server (GET /api/version) is on another commit, this copy is an older one still being served
 * from the browser's cache, and it says so.
 */
export function BuildMarker({
  label = BUILD_LABEL,
  commit = BUILD.commit,
  serverCommit = null,
}: {
  label?: string;
  commit?: string;
  serverCommit?: string | null;
}) {
  const differs = compareBuilds(commit, serverCommit) === 'differs';
  return (
    <p
      data-testid="build-marker"
      className="mt-10 mb-2 text-center text-[11px] font-mono text-gray-400 select-text"
    >
      {label}
      {differs && serverCommit
        ? ` (the server has ${shortCommit(serverCommit)}: reload to update this copy)`
        : ''}
    </p>
  );
}

/** The marker with the server's commit read once when it shows. */
export function LiveBuildMarker() {
  const [serverCommit, setServerCommit] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetchServerBuild().then((b) => {
      if (live) setServerCommit(b?.commit ?? null);
    });
    return () => {
      live = false;
    };
  }, []);
  return <BuildMarker serverCommit={serverCommit} />;
}
