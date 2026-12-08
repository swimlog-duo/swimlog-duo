const fs = require('fs');
const file = 'src/components/menus/MenuDetailPrintPage.tsx';
let content = fs.readFileSync(file, 'utf8');

// 1. Imports
const topImportTarget = "import React, { useMemo, useState } from 'react';";
const topImportReplacement = "import React, { useMemo, useState } from 'react';\nimport html2canvas from 'html2canvas';\nimport { jsPDF } from 'jspdf';";
if (content.includes(topImportTarget)) {
  content = content.replace(topImportTarget, topImportReplacement);
}

// 2. Helper CollapsibleText
const helperCode = `
function CollapsibleText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const isLong = text.length > 50 || text.includes('\\n');
  if (!isLong) {
    return <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</span>;
  }
  return (
    <div className="space-y-1">
      <div className={\`whitespace-pre-wrap break-words [overflow-wrap:anywhere] \${!expanded ? "line-clamp-2" : ""}\`}>
        {text}
      </div>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="no-print text-[11px] font-semibold text-[var(--accent)] hover:underline inline-flex items-center gap-1"
      >
        {expanded ? "閉じる" : "続きを読む"}
      </button>
    </div>
  );
}
`;
if (!content.includes("function CollapsibleText")) {
  content = content.replace("export const MenuDetailPrintPage: React.FC = () => {", helperCode + "\nexport const MenuDetailPrintPage: React.FC = () => {");
}

// 3. Print button replacement
const oldPrintButton = `          <button
            type="button"
            onClick={() => window.print()}
            className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>印刷 / PDF</span>
          </button>`;

const newPrintButton = `          <button
            type="button"
            onClick={async () => {
              const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
              if (isIOS) {
                try {
                  const element = document.getElementById(\`menu-print-sheet-\${menu.id}\`);
                  if (!element) {
                    window.print();
                    return;
                  }
                  const canvas = await html2canvas(element, { scale: 2, useCORS: true, logging: false });
                  const imgData = canvas.toDataURL('image/png');
                  const pdf = new jsPDF('p', 'mm', 'a4');
                  const imgWidth = 210;
                  const pageHeight = 295;
                  const imgHeight = (canvas.height * imgWidth) / canvas.width;
                  let heightLeft = imgHeight;
                  let position = 0;

                  pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
                  heightLeft -= pageHeight;

                  while (heightLeft >= 0) {
                    position = heightLeft - imgHeight;
                    pdf.addPage();
                    pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
                    heightLeft -= pageHeight;
                  }

                  const pdfBlob = pdf.output('blob');
                  const pdfFile = new File([pdfBlob], \`\${activeVersion.title || 'menu'}.pdf\`, { type: 'application/pdf' });

                  if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
                    await navigator.share({
                      files: [pdfFile],
                      title: activeVersion.title,
                      text: '練習メニューPDF',
                    });
                  } else {
                    const pdfUrl = URL.createObjectURL(pdfBlob);
                    const newWindow = window.open(pdfUrl, '_blank');
                    if (!newWindow) {
                      alert('ポップアップがブロックされました。Safariの共有メニューまたはリンクからPDFをご確認ください。');
                    }
                  }
                } catch (err) {
                  console.error('PDF generation failed, falling back to window.print()', err);
                  window.print();
                }
              } else {
                window.print();
              }
            }}
            className="aquvia-btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>印刷 / PDF</span>
          </button>`;

if (content.includes(oldPrintButton)) {
  content = content.replace(oldPrintButton, newPrintButton);
}

// 4. Article id
const oldArticle = '<article className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-5 print:border-slate-300 print:shadow-none">';
const newArticle = '<article id={`menu-print-sheet-${menu.id}`} className="aquvia-surface rounded-3xl p-5 sm:p-6 space-y-5 print:border-slate-300 print:shadow-none">';
if (content.includes(oldArticle)) {
  content = content.replace(oldArticle, newArticle);
}

// 5. Mobile memo
const oldMobileMemo = `{memo && (
                  <p className="text-xs text-[var(--text-secondary)] break-words [overflow-wrap:anywhere]">
                    {memo}
                  </p>
                )}`;
const newMobileMemo = `{memo && (
                  <div className="text-xs text-[var(--text-secondary)]">
                    <CollapsibleText text={memo} />
                  </div>
                )}`;
if (content.includes(oldMobileMemo)) {
  content = content.replace(oldMobileMemo, newMobileMemo);
}

// 6. Desktop table cell
const oldDesktopCell = `<td className="py-2.5 pl-3 text-xs text-[var(--text-secondary)]">
                      {[row.instruction, row.free_text].filter(Boolean).join(' / ') || '—'}
                    </td>`;
const newDesktopCell = `<td className="py-2.5 pl-3 text-xs text-[var(--text-secondary)]">
                      {([row.instruction, row.free_text].filter(Boolean).join(' / ')) ? (
                        <CollapsibleText text={[row.instruction, row.free_text].filter(Boolean).join(' / ')} />
                      ) : (
                        '—'
                      )}
                    </td>`;
if (content.includes(oldDesktopCell)) {
  content = content.replace(oldDesktopCell, newDesktopCell);
}

fs.writeFileSync(file, content, 'utf8');
console.log('Successfully updated MenuDetailPrintPage.tsx via helper script!');
