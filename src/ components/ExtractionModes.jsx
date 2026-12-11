export default function ExtractionModes({
  value,
  onChange,
}) {
  const modes = [
    { value: "complete", label: "Complete website" },
    { value: "source", label: "Website source" },
    { value: "screenshots", label: "Screenshots only" },
    { value: "resources", label: "Selected resources" },
  ];

  return (
    <div className="extraction-modes">
      {modes.map((mode) => (
        <button
          key={mode.value}
          type="button"
          className={value === mode.value ? "active" : ""}
          onClick={() => onChange(mode.value)}
        >
          {mode.label}
        </button>
      ))}
    </div>
  );
}
