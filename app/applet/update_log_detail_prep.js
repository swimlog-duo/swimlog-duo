const fs = require('fs');
const file = 'src/components/logs/PracticeLogDetailPage.tsx';
let content = fs.readFileSync(file, 'utf8');

// 1. Remove Record History Timeline section
const historySectionRegex = /\s*\{\/\* Record History Timeline \*\/\}[\s\S]*?<\/section>/;
if (historySectionRegex.test(content)) {
  content = content.replace(historySectionRegex, '');
  console.log('Successfully removed Record History Timeline section.');
} else {
  console.log('Warning: Record History Timeline section not found via regex.');
}

// 2. Refine set results & times display according to requirements:
// - Set name and distance/reps in structured card header with clear hierarchy (e.g. Set 1 · 50m×4本)
// - Rating / evaluation on the same row or aligned right
// - Times displayed in a 2-column grid format (#1 on left, time on right), filtering out unmeasured times (time_ms == null) entirely! If all unmeasured, omit time section.
// - Memo section separated with clear visuals, preserve newlines, wrap naturally.

fs.writeFileSync(file, content, 'utf8');
console.log('Updated PracticeLogDetailPage.tsx');
'
