import { useState, useRef, useCallback } from "react";
import { motion } from "framer-motion";

interface TagInputProps {
  allTags: string[];
  activeTags: string[];
  onAdd: (tag: string) => void;
}

export function TagInput({ allTags, activeTags, onAdd }: TagInputProps) {
  const [query, setQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = query.trim()
    ? allTags.filter(
        (t) =>
          t.toLowerCase().includes(query.toLowerCase()) &&
          !activeTags.includes(t)
      )
    : [];

  const exactMatch = allTags.some(
    (t) => t.toLowerCase() === query.trim().toLowerCase()
  );
  const showCreateOption =
    query.trim().length > 0 && !exactMatch && !activeTags.includes(query.trim());

  const suggestions = [...filtered];
  const totalItems = suggestions.length + (showCreateOption ? 1 : 0);

  const handleSelect = useCallback(
    (tag: string) => {
      onAdd(tag);
      setQuery("");
      setHighlightIndex(0);
      inputRef.current?.focus();
    },
    [onAdd]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((i) => (i + 1) % Math.max(totalItems, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((i) => (i - 1 + Math.max(totalItems, 1)) % Math.max(totalItems, 1));
    } else if (e.key === "Enter" && query.trim()) {
      e.preventDefault();
      if (highlightIndex < suggestions.length) {
        handleSelect(suggestions[highlightIndex]);
      } else if (showCreateOption) {
        handleSelect(query.trim());
      }
    } else if (e.key === "Tab" && showCreateOption) {
      e.preventDefault();
      handleSelect(query.trim());
    }
  };

  return (
    <div className="flex flex-col">
      <div className="px-4 py-2">
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="w-full text-sm py-2 bg-transparent border-none outline-none placeholder:text-muted-foreground"
          placeholder="Add tags..."
        />
      </div>

      {totalItems > 0 && (
        <div
          className="max-h-[200px] overflow-y-auto"
          style={{ scrollbarWidth: "none" }}
        >
          {suggestions.map((tag, i) => (
            <motion.button
              key={tag}
              initial={false}
              animate={{
                backgroundColor:
                  i === highlightIndex
                    ? "hsl(240 4.8% 95.9%)"
                    : "transparent",
              }}
              transition={{ duration: 0.1 }}
              className="w-full px-4 py-2 flex justify-between items-center text-left text-sm text-foreground hover:bg-muted transition-colors duration-100 cursor-default"
              onClick={() => handleSelect(tag)}
              onMouseEnter={() => setHighlightIndex(i)}
              style={{ borderRadius: 4 }}
            >
              <span>{tag}</span>
              {activeTags.includes(tag) && (
                <span className="text-[10px] text-muted-foreground">Added</span>
              )}
            </motion.button>
          ))}

          {showCreateOption && (
            <motion.button
              initial={false}
              animate={{
                backgroundColor:
                  highlightIndex === suggestions.length
                    ? "hsl(240 4.8% 95.9%)"
                    : "transparent",
              }}
              transition={{ duration: 0.1 }}
              className="w-full px-4 py-2 flex justify-between items-center text-left text-sm text-foreground hover:bg-muted transition-colors duration-100 cursor-default"
              onClick={() => handleSelect(query.trim())}
              onMouseEnter={() => setHighlightIndex(suggestions.length)}
              style={{ borderRadius: 4 }}
            >
              <span>
                Create "<span className="font-medium">{query.trim()}</span>"
              </span>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent/10 text-accent">
                New
              </span>
            </motion.button>
          )}
        </div>
      )}
    </div>
  );
}
