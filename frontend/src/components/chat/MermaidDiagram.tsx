'use client';

import React, { useEffect, useId, useState } from 'react';
import { Code2, Eye } from 'lucide-react';

interface MermaidDiagramProps {
  chart: string;
}

let mermaidLoadPromise: Promise<any> | null = null;

function loadMermaid(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const win = window as unknown as { mermaid?: any };
  if (win.mermaid) return Promise.resolve(win.mermaid);
  if (mermaidLoadPromise) return mermaidLoadPromise;

  mermaidLoadPromise = new Promise((resolve) => {
    const existing = document.getElementById('mermaid-cdn-script');
    if (existing) {
      existing.addEventListener('load', () => resolve(win.mermaid || null));
      existing.addEventListener('error', () => resolve(null));
      return;
    }
    const script = document.createElement('script');
    script.id = 'mermaid-cdn-script';
    script.src = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js';
    script.async = true;
    script.onload = () => {
      if (win.mermaid) {
        win.mermaid.initialize({
          startOnLoad: false,
          theme: 'dark',
          securityLevel: 'loose',
        });
      }
      resolve(win.mermaid || null);
    };
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });

  return mermaidLoadPromise;
}

export function MermaidDiagram({ chart }: MermaidDiagramProps) {
  const uniqueId = useId().replace(/:/g, '_');
  const [svg, setSvg] = useState<string>('');
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    let active = true;
    const render = async () => {
      const mermaid = await loadMermaid();
      if (!mermaid || !active) return;
      try {
        const { svg: renderedSvg } = await mermaid.render(`mmd_${uniqueId}`, chart.trim());
        if (active && renderedSvg) {
          setSvg(renderedSvg);
        }
      } catch {
        if (active) setSvg('');
      }
    };
    void render();
    return () => {
      active = false;
    };
  }, [chart, uniqueId]);

  return (
    <div className="my-3.5 rounded-xl overflow-hidden border border-[var(--border-card)] bg-[#0f1122] shadow-sm">
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-black/40 border-b border-white/[0.08] text-[11px] text-slate-300 font-mono">
        <span className="uppercase tracking-wider font-semibold text-emerald-400">Mermaid Diagram</span>
        <button
          type="button"
          onClick={() => setShowCode((p) => !p)}
          className="flex items-center gap-1 text-slate-300 hover:text-white transition-colors py-0.5 px-1.5 rounded hover:bg-white/[0.1]"
        >
          {showCode ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
          <span>{showCode ? 'View Diagram' : 'View Source'}</span>
        </button>
      </div>
      {svg && !showCode ? (
        <div
          className="p-4 overflow-x-auto flex justify-center bg-[#0c0d18]"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <pre className="p-4 text-xs font-mono text-cyan-300 overflow-x-auto leading-relaxed">
          {chart}
        </pre>
      )}
    </div>
  );
}
