import { useQuery, useQueryClient } from '@tanstack/react-query';
import Prism from 'prismjs';
import 'prismjs/themes/prism.css';
import { useMemo, useState } from 'react';
import { API_URL, DRAFT_FILES_QUERY_KEY, fetchDraftFiles, type DraftFile } from './lib/api';

/**
 * /my-site — the member's window onto their Draft: the file list, a read-only
 * syntax-highlighted code view, and the sandboxed live preview.
 *
 * READ-ONLY by design (CONTEXT.md): the kid can SEE their files — watch
 * style.css appear when the coach suggests extracting it — but v1 has one
 * editing path (the AI chat, a later slice), which keeps the policy gate
 * honest. Direct hand-editing is deliberately v2.
 *
 * The preview iframe loads the member's own Draft from the API at a real URL
 * (`/api/site/preview/`, trailing slash so relative links resolve), and its
 * `sandbox="allow-scripts"` attribute matches the Content-Security-Policy the
 * API stamps on every preview response: the member's HTML/JS runs as an
 * opaque origin — games work, but the document can never act with the
 * member's cookie.
 */

/** Map a Draft file extension to the Prism grammar that highlights it. */
const PRISM_LANGUAGES: Record<string, string> = {
  html: 'markup',
  css: 'css',
  js: 'javascript',
};

function prismLanguageFor(path: string): string | null {
  const ext = path.slice(path.lastIndexOf('.') + 1);
  return PRISM_LANGUAGES[ext] ?? null;
}

/** "12.3 KB"-style label for the file list (Drafts are capped in the KB–MB range). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The read-only code view. Highlighting runs through Prism on the already-
 * fetched contents; the output is Prism's own markup, so the only HTML
 * injected is what the highlighter generates from escaped source text.
 */
function CodeView({ file }: { file: DraftFile }) {
  const language = prismLanguageFor(file.path);
  const highlighted = useMemo(() => {
    if (file.content == null || language == null) return null;
    const grammar = Prism.languages[language];
    if (!grammar) return null;
    return Prism.highlight(file.content, grammar, language);
  }, [file.content, language]);

  if (file.kind === 'image') {
    return (
      <div className="site-code-empty">
        <p>
          <strong>{file.path}</strong> is an image ({formatBytes(file.bytes)}). You can see it in
          the preview wherever your pages use it.
        </p>
      </div>
    );
  }

  if (highlighted == null) {
    return (
      <pre className="site-code-pre">
        <code>{file.content ?? ''}</code>
      </pre>
    );
  }

  return (
    <pre className="site-code-pre">
      <code
        className={`language-${language ?? 'none'}`}
        // Prism output: source text is escaped by the highlighter itself.
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />
    </pre>
  );
}

/** The sandboxed live preview panel, with a refresh control. */
function SitePreview({ onRefresh, nonce }: { onRefresh: () => void; nonce: number }) {
  return (
    <div className="site-panel site-preview">
      <div className="site-panel-head">
        <span className="site-panel-label">Preview</span>
        <button type="button" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      <iframe
        // Remount on refresh so the iframe re-fetches the Draft.
        key={nonce}
        className="site-preview-frame"
        src={`${API_URL}/api/site/preview/`}
        // Matches the API's Content-Security-Policy: sandbox allow-scripts.
        // NO allow-same-origin: the Draft runs as an opaque origin.
        sandbox="allow-scripts"
        title="Your site preview"
      />
    </div>
  );
}

export function MySitePage() {
  const queryClient = useQueryClient();
  const draftQuery = useQuery({
    queryKey: DRAFT_FILES_QUERY_KEY,
    queryFn: fetchDraftFiles,
    retry: false,
  });
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: DRAFT_FILES_QUERY_KEY });
    setPreviewNonce((n) => n + 1);
  }

  if (draftQuery.isPending) {
    return (
      <section className="my-site">
        <div className="eyebrow">Personal site</div>
        <h1>
          My <em>Site</em>
        </h1>
        <p>Loading your Draft…</p>
      </section>
    );
  }

  if (draftQuery.error) {
    return (
      <section className="my-site">
        <div className="eyebrow">Personal site</div>
        <h1>
          My <em>Site</em>
        </h1>
        <p>Could not load your Draft. Please try again.</p>
        <button type="button" onClick={() => void draftQuery.refetch()}>
          Try again
        </button>
      </section>
    );
  }

  const files = draftQuery.data;
  const selected = files.find((f) => f.path === selectedPath) ?? files[0] ?? null;

  return (
    <section className="my-site">
      <div className="eyebrow">Personal site</div>
      <h1>
        My <em>Site</em>
      </h1>
      <p>
        This is your Draft — the private working copy of your Personal site. Browse the files, read
        the code, and watch it run in the preview.
      </p>

      {files.length === 0 ? (
        <p className="muted">
          Your Draft is empty for now. Files will appear here as you build your site.
        </p>
      ) : (
        <div className="site-studio">
          <aside className="site-panel site-files">
            <div className="site-panel-head">
              <span className="site-panel-label">Files</span>
            </div>
            <ul className="site-file-list">
              {files.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    className={
                      selected && file.path === selected.path
                        ? 'site-file-button active'
                        : 'site-file-button'
                    }
                    onClick={() => setSelectedPath(file.path)}
                  >
                    <span className="site-file-name">{file.path}</span>
                    <span className="site-file-size">{formatBytes(file.bytes)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <div className="site-panel site-code">
            <div className="site-panel-head">
              <span className="site-panel-label">{selected ? selected.path : 'Code'}</span>
              <span className="site-panel-note">read-only</span>
            </div>
            {selected && <CodeView file={selected} />}
          </div>

          <SitePreview onRefresh={refresh} nonce={previewNonce} />
        </div>
      )}
    </section>
  );
}
