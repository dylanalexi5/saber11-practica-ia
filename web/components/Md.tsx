"use client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

// Markdown + LaTeX (KaTeX). `throwOnError:false` ⇒ una fórmula mala se ve como texto rojo, no rompe la pantalla.
export function Md({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false }]]}
        components={{
          table: (p) => (
            <div className="overflow-x-auto rounded-chico border border-linea">
              <table className="border-collapse text-sm w-full" {...p} />
            </div>
          ),
          th: (p) => <th className="border border-linea px-2.5 py-2 bg-papel-2 text-left" {...p} />,
          td: (p) => <td className="border border-linea px-2.5 py-2" {...p} />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
