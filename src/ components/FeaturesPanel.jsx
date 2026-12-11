import React from 'react';

const features = [
  ['◷', 'Know what is happening', 'Live progress, elapsed time and an estimated remaining range.'],
  ['▧', 'Choose your output', 'Capture screenshots, source files or selected resource types.'],
  ['↧', 'Take it with you', 'Download a ZIP package and preview the extracted page.'],
  ['◐', 'Work your way', 'Switch between light and dark themes anytime.']
];

export default function FeaturesPanel() {
  return <aside className="card sidecard"><div className="sidehead"><h2>Built for focused capture</h2><span className="pill">PHASE 2</span></div>
    {features.map(([icon, title, description]) => <div className="feature" key={title}><div className="featureicon">{icon}</div><div><strong>{title}</strong><p>{description}</p></div></div>)}
    <div className="note">Extraction quality depends on the target website. Protected media, private APIs and server-side application logic may not be reproducible offline.</div>
  </aside>;
}
