import { motion, AnimatePresence } from "framer-motion";
import { X } from "lucide-react";

interface TagCloudProps {
  tags: string[];
  onRemove: (tag: string) => void;
}

export function TagCloud({ tags, onRemove }: TagCloudProps) {
  if (tags.length === 0) {
    return (
      <p className="text-[12px] text-muted-foreground py-1">
        No tags yet. Type to create one.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      <AnimatePresence mode="popLayout">
        {tags.map((tag) => (
          <motion.span
            key={tag}
            layout
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-muted text-foreground text-[12px] font-medium group cursor-default"
          >
            {tag}
            <button
              onClick={() => onRemove(tag)}
              className="text-muted-foreground hover:text-foreground transition-colors duration-100 opacity-0 group-hover:opacity-100"
            >
              <X size={10} />
            </button>
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
