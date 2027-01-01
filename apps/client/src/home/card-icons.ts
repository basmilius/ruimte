import type { HomeCard } from '@ruimte/contracts';
import {
    AlarmClock,
    CalendarClock,
    CalendarDays,
    ChartNoAxesColumn,
    CircleAlert,
    CircleCheck,
    CircleQuestionMark,
    CircleX,
    Clock,
    GitCommitHorizontal,
    GitPullRequestArrow,
    Hand,
    Lightbulb,
    ListChecks,
    Newspaper,
    Sun,
    Sunrise,
    Tag,
    TrendingDown,
    TrendingUp,
    TriangleAlert,
    type LucideIcon
} from 'lucide-react';
import { projectIconGlyphOf } from '@/surface/project-icons';

/* What an agent reaches for on such a page and nobody picks for a project. */
const CARD_ICONS: Partial<Record<string, LucideIcon>> = {
    'alarm-clock': AlarmClock,
    'calendar-clock': CalendarClock,
    'calendar-days': CalendarDays,
    'chart-no-axes-column': ChartNoAxesColumn,
    'circle-alert': CircleAlert,
    'circle-check': CircleCheck,
    'circle-question-mark': CircleQuestionMark,
    'circle-x': CircleX,
    clock: Clock,
    'git-commit-horizontal': GitCommitHorizontal,
    'git-pull-request-arrow': GitPullRequestArrow,
    hand: Hand,
    lightbulb: Lightbulb,
    'list-checks': ListChecks,
    newspaper: Newspaper,
    sun: Sun,
    sunrise: Sunrise,
    tag: Tag,
    'trending-down': TrendingDown,
    'trending-up': TrendingUp,
    'triangle-alert': TriangleAlert
};

/* Null for a name this client has no icon for, which then draws none. Every icon Lucide has would be a chunk of its own. */
export function cardIconOf(card: HomeCard): LucideIcon | null {
    // Lucide's own names are kebab-case, but an agent may write the component's.
    const name = card.icon?.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

    return name === undefined ? null : (CARD_ICONS[name] ?? projectIconGlyphOf(name));
}

const TONES: Partial<Record<string, string>> = {
    info: 'text-accent',
    success: 'text-positive',
    warning: 'text-status-needs-you',
    danger: 'text-status-error'
};

export function toneClassOf(card: HomeCard): string {
    return TONES[card.tone ?? ''] ?? 'text-text-muted';
}
