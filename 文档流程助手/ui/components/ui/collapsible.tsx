import type { ComponentProps } from 'react';
// Work's existing disclosure markup is retained to preserve native keyboard,
// scroll anchoring and group-open selectors in the migrated conversation UI.
export function Collapsible(props: ComponentProps<'details'>) { return <details {...props} />; }
export function CollapsibleTrigger(props: ComponentProps<'summary'>) { return <summary {...props} />; }
