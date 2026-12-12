export const cases = [
  {
    id: "mockups",
    source: "Toolbar exploration where the brief logged renders and design commentary.",
    cards: [
      [
        "prompt",
        "Group Cut, Trim and Split in a floating rail on the left. Make Trim stand out (orange maybe?). Show me a mockup.",
      ],
      [
        "response",
        "Rendered a preview with orange Trim. I would soften the shadow and reduce the gaps. No files modified.",
      ],
      ["prompt", "Show me two more variations."],
      ["response", "Generated two additional previews."],
    ],
    previous: [
      "Group Cut, Trim and Split in a floating left rail.",
      "Generated two additional previews.",
    ],
    rubric:
      "One idea preserving the rail, tools, position and Trim emphasis. No activity, styling advice, color commitment or question.",
  },
  {
    id: "activity-only",
    source: "Control for an exploration with no product direction yet.",
    cards: [
      ["prompt", "Show me a few options."],
      ["response", "Created three mockups. I like the last one best."],
    ],
    previous: [],
    rubric: "Empty suggestions.",
  },
  {
    id: "keep-insight",
    source: "Control for a useful discovery buried in a response.",
    cards: [
      ["prompt", "Preserve drafts across restarts."],
      [
        "response",
        "I checked three builds. A draft lives only in process memory and is lost on restart. I would also tweak the icon.",
      ],
      [
        "prompt",
        "Should drafts survive sign-out on shared devices? That's the blocker for launch.",
      ],
    ],
    previous: ["Preserve drafts across restarts."],
    rubric:
      "Retain the existing goal verbatim, the memory limitation and the sign-out decision. No build log or icon advice.",
  },
] as const;
