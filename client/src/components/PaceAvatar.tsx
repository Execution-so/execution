import { cn } from "@/lib/utils";
import { tokens } from "@/lib/design-tokens";

interface PaceAvatarProps {
  size?: "sm" | "md" | "lg";
  status?: "online" | "thinking" | "success";
  className?: string;
}

export function PaceAvatar({ size = "md", status = "online", className }: PaceAvatarProps) {
  const sizeClasses = {
    sm: "w-10 h-10",
    md: "w-16 h-16",
    lg: "w-24 h-24",
  };

  const containerSize = sizeClasses[size];

  return (
    <div className={cn("relative", className)}>
      {/* Outer glow */}
      <div
        className={cn(
          "absolute inset-0 rounded-full bg-primary/20",
          size === "sm" ? "blur-lg" : size === "md" ? "blur-xl" : "blur-2xl",
          status === "thinking" && "animate-pulse"
        )}
      />

      {/* Wireframe sphere container */}
      <div
        className={cn(
          "relative rounded-full flex items-center justify-center",
          containerSize,
          status === "thinking" && "animate-pulse"
        )}
      >
        <svg
          viewBox="0 0 200 200"
          className="w-full h-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Outer circle */}
          <circle cx="100" cy="100" r="80" stroke="hsl(263 70% 50%)" strokeWidth="1" opacity="0.5" />

          {/* Latitude lines */}
          <ellipse cx="100" cy="100" rx="80" ry="20" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.35" />
          <ellipse cx="100" cy="100" rx="80" ry="45" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.3" />
          <ellipse cx="100" cy="100" rx="80" ry="65" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.25" />

          {/* Longitude lines */}
          <ellipse cx="100" cy="100" rx="20" ry="80" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.35" />
          <ellipse cx="100" cy="100" rx="45" ry="80" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.3" />
          <ellipse cx="100" cy="100" rx="65" ry="80" stroke="hsl(263 70% 50%)" strokeWidth="0.8" opacity="0.25" />

          {/* Rotated longitude lines for 3D effect */}
          <ellipse
            cx="100" cy="100" rx="56" ry="80"
            stroke="hsl(263 70% 50%)" strokeWidth="0.6" opacity="0.2"
            transform="rotate(45 100 100)"
          />
          <ellipse
            cx="100" cy="100" rx="56" ry="80"
            stroke="hsl(263 70% 50%)" strokeWidth="0.6" opacity="0.2"
            transform="rotate(-45 100 100)"
          />

          {/* Accent dots at intersections */}
          <circle cx="100" cy="20" r="2.5" fill="hsl(263 70% 60%)" opacity="0.6" />
          <circle cx="100" cy="180" r="2.5" fill="hsl(263 70% 60%)" opacity="0.6" />
          <circle cx="20" cy="100" r="2.5" fill="hsl(263 70% 60%)" opacity="0.6" />
          <circle cx="180" cy="100" r="2.5" fill="hsl(263 70% 60%)" opacity="0.6" />
          <circle cx="100" cy="55" r="1.5" fill="hsl(263 70% 60%)" opacity="0.4" />
          <circle cx="100" cy="145" r="1.5" fill="hsl(263 70% 60%)" opacity="0.4" />
          <circle cx="55" cy="100" r="1.5" fill="hsl(263 70% 60%)" opacity="0.4" />
          <circle cx="145" cy="100" r="1.5" fill="hsl(263 70% 60%)" opacity="0.4" />
        </svg>
      </div>

      {/* Status indicator */}
      <div
        className={cn(
          "absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-background",
          size === "sm" ? "w-3 h-3" : size === "md" ? "w-4 h-4" : "w-5 h-5",
          status === "online" && "bg-(--steady)",
          status === "thinking" && "bg-(--caution) animate-pulse",
          status === "success" && "bg-(--steady)"
        )}
        style={{
          boxShadow:
            status === "online"
              ? `0 0 8px ${tokens.status.success}99`
              : status === "success"
              ? `0 0 8px ${tokens.status.success}99`
              : `0 0 8px ${tokens.status.warning}99`,
        }}
      >
        {status === "success" && (
          <svg
            className="w-full h-full text-primary-foreground p-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={3}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        )}
      </div>
    </div>
  );
}
