// Function-key bar along the bottom of the billing screens.
export default function KeyHints({ keys }: { keys: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-1.5 bg-gray-800 text-gray-200 text-[11px] rounded-md">
      {keys.map(([k, label]) => (
        <span key={k} className="whitespace-nowrap">
          <kbd className="px-1.5 py-0.5 mr-1 rounded bg-gray-600 text-white font-mono text-[10px]">{k}</kbd>{label}
        </span>
      ))}
    </div>
  );
}
