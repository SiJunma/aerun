import React from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import { useTheme } from '../../../contexts/ThemeProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { useSmiles } from '../../../contexts/SmilesProvider';
import { useReactions } from '../../../contexts/ReactionsProvider';

// Renders inside SandboxProviders so every story receives mock contexts
// (never the parent shell's real AuthProvider / I18nProvider / DesignProvider).
const SandboxStoryOutlet = ({ story, controlValues, onAction }) => {
  const auth = useAuth();
  const i18n = useI18n();
  const design = useDesign();
  const theme = useTheme();
  const toast = useToast();
  const smiles = useSmiles();
  const reactions = useReactions();

  if (!story) return null;

  const env = {
    ...auth,
    ...i18n,
    ...design,
    ...theme,
    ...toast,
    smiles,
    reactions,
    onAction,
  };

  if (typeof story.render === 'function') {
    return story.render(controlValues, env);
  }

  const StoryComponent = story.component;
  if (!StoryComponent) return null;
  const props = typeof story.getProps === 'function'
    ? story.getProps(controlValues, env)
    : controlValues;

  return <StoryComponent {...props} />;
};

export default SandboxStoryOutlet;
