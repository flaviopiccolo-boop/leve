import { useCallback, useEffect, useRef, useState } from 'react';
import { FileCode2, Search } from 'lucide-react';
import ContentSearch from './ContentSearch';
import { indexFiles, native, type ContentMatch, type FileEntry } from './workspace';

export type SearchMode = 'files' | 'contents';

/** Finds files by name. The state outlives the search panel, which unmounts when its tab is hidden. */
export function useFileSearch(refresh: number, notify: (message: string) => void) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<FileEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const fileIndex = useRef<Promise<FileEntry[]> | null>(null);

  useEffect(() => { fileIndex.current = null; }, [refresh]);

  useEffect(() => {
    if (!query.trim()) { setMatches([]); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      fileIndex.current ??= indexFiles();
      void fileIndex.current.then(entries => {
        if (!cancelled) setMatches(entries.filter(entry => entry.path.toLowerCase().includes(query.toLowerCase())).slice(0, 100));
      }).catch(error => { if (!cancelled) notify(String(error)); }).finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, refresh, notify]);

  const clearMatches = useCallback(() => setMatches([]), []);
  const clearSearch = useCallback(() => { setQuery(''); setMatches([]); }, []);
  return { fileSearch: { query, matches, searching, onQueryChange: setQuery }, clearMatches, clearSearch };
}

export default function SearchPanel({ query, matches, searching, onQueryChange, mode, onModeChange, root, blocked, refresh, onOpenFile, onOpenMatch }: {
  query: string; matches: FileEntry[]; searching: boolean; onQueryChange: (query: string) => void;
  mode: SearchMode; onModeChange: (mode: SearchMode) => void;
  root: string | null; blocked: boolean; refresh: number;
  onOpenFile: (path: string) => void; onOpenMatch: (match: ContentMatch) => void;
}) {
  const heading = <>
    <div className="panel-heading">SEARCH</div>
    <div className="search-modes" role="tablist" aria-label="Search mode"><button role="tab" aria-selected={mode === 'files'} onClick={() => onModeChange('files')}>Files</button><button role="tab" aria-selected={mode === 'contents'} onClick={() => onModeChange('contents')}>Contents</button></div>
  </>;
  return <div className="search-panel panel-layout">
    {mode === 'contents' ? <ContentSearch heading={heading} root={root} blocked={blocked || (native && !root)} refresh={refresh} onOpen={onOpenMatch} /> : <>
      <div className="panel-toolbar search-tools">
        {heading}
        <label className="search-input"><Search size={14} /><input id="file-search" value={query} onChange={event => onQueryChange(event.target.value)} placeholder="File name or path" /></label>
      </div>
      <div className="panel-body">
        <p className="panel-description">{searching ? 'Searching…' : query ? `${matches.length} result(s)` : 'Find files in your project. Use Ctrl+F to search within the code.'}</p>
        {matches.map(entry => <button className="search-result" key={entry.path} onClick={() => onOpenFile(entry.path)}><FileCode2 size={14} /><span>{entry.name}<small>{entry.path}</small></span></button>)}
        {query && <p className="panel-description">Up to 5,000 files · skips dependencies and build folders.</p>}
      </div>
    </>}
  </div>;
}
