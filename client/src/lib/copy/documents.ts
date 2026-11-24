export const documentsCopy = {
  header: {
    title: "Documents",
    subtitle:
      "Strategic context Pace draws on: PRDs, plans, retros, customer notes.",
  },
  empty: {
    noDocs: {
      title: "Bring Pace your strategic context",
      description:
        "Upload PRDs, planning docs, customer notes, retros, anything that explains what your team is doing and why. Pace extracts insights and weaves them into every recommendation.",
      primaryCTA: { label: "Upload a document", primary: true as const },
    },
    noSelection: {
      title: "Pick a document to see Pace's read",
      description:
        "Click any document on the left and Pace will surface the strategic insights it found.",
    },
    processing: {
      title: "Pace is reading…",
      description: "Insights usually appear within 30 seconds for a typical doc.",
    },
  },
  paceSays:
    "I read these docs once on upload and use them to ground every recommendation. The richer the context here, the sharper my suggestions get.",
} as const;
