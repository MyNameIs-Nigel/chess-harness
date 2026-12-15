import { Bot, Cpu, User, type LucideIcon, type LucideProps } from "lucide-react";
import type { PlayerConfig } from "../../shared/types";

/** One size and stroke for every interface icon. */
export function Icon({ as: Glyph, size = 16, ...rest }: { as: LucideIcon } & LucideProps) {
  return <Glyph size={size} strokeWidth={1.5} aria-hidden="true" {...rest} />;
}

export const KIND_ICONS: Record<PlayerConfig["kind"], LucideIcon> = {
  human: User,
  llm: Bot,
  stockfish: Cpu,
};

export function PlayerIcon({ config, size }: { config: PlayerConfig; size?: number }) {
  return <Icon as={KIND_ICONS[config.kind]} size={size} />;
}
