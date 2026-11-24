import { Reorder } from "framer-motion";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { GripVertical } from "lucide-react";

interface SortableListProps<T> {
  items: T[];
  onReorder: (items: T[]) => void;
  renderItem: (item: T) => React.ReactNode;
  keyExtractor: (item: T) => string;
}

export function SortableList<T>({ items, onReorder, renderItem, keyExtractor }: SortableListProps<T>) {
  return (
    <Reorder.Group axis="y" values={items} onReorder={onReorder} className="space-y-2">
      {items.map((item) => (
        <Reorder.Item key={keyExtractor(item)} value={item} className="relative">
          <div className="flex items-center gap-2 group">
            <div className="absolute -left-6 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground p-1">
               <GripVertical size={16} />
            </div>
            <div className="flex-1 w-full bg-muted border border-border rounded-xl transition-colors hover:border-foreground/20">
               {renderItem(item)}
            </div>
          </div>
        </Reorder.Item>
      ))}
    </Reorder.Group>
  );
}
