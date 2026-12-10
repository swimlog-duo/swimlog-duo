const fs = require('fs');
const file = 'src/components/logs/PracticeLogDetailPage.tsx';
let content = fs.readFileSync(file, 'utf8');

// Also update entry impression display to have clear separation and whitespace-pre-wrap
const oldEntryImp = `{entry.impression && (
              <div className="aquvia-surface-elevated rounded-2xl p-3.5 text-sm text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                <span className="text-xs font-semibold text-[var(--text-muted)] mr-2">
                  選手の感想:
                </span>
                {entry.impression}
              </div>
            )}`;

const newEntryImp = `{entry.impression && (
              <div className="aquvia-surface-elevated rounded-2xl p-4 text-sm text-[var(--text-primary)] space-y-1.5 break-words [overflow-wrap:anywhere]">
                <div className="text-xs font-semibold text-[var(--text-muted)]">
                  選手の感想
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">
                  {entry.impression}
                </p>
              </div>
            )}`;

if (content.includes(oldEntryImp)) {
  content = content.replace(oldEntryImp, newEntryImp);
  console.log('Successfully updated entry impression display.');
}

fs.writeFileSync(file, content, 'utf8');
console.log('Updated PracticeLogDetailPage.tsx entry impression.');
'
