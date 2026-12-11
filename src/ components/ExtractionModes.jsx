import React from 'react';

export const EXTRACTION_MODES = [
  { id: 'complete', icon: '▣', name: 'Complete website', desc: 'Pages, source code and assets' },
  { id: 'source', icon: '⌘', name: 'Website source', desc: 'HTML, CSS, JS and chosen assets' },
  { id: 'screenshots', icon: '▧', name: 'Screenshots only', desc: 'Full-page visual captures' },
  { id: 'resources', icon: '▤', name: 'Selected resources', desc: 'Choose specific asset types' }
];

export default function ExtractionModes({ value, onChange, disabled = false }) {
  return <div className="modes">
    {EXTRACTION_MODES.map(mode => <button key={mode.id} type="button" className={`mode ${value === mode.id ? 'active' : ''}`} onClick={() => onChange(mode.id)} disabled={disabled}>
      <div className="modeicon">{mode.icon}</div><strong>{mode.name}</strong><span>{mode.desc}</span>
    </button>)}
  </div>;
}
