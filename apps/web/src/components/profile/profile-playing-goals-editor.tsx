import { playingGoalIds, type PlayerProfile, type PlayingGoal } from '@tender/contracts';
import {
  ProfileOptionSetEditor,
  type ProfileOptionSetEditorProps,
} from './profile-option-set-editor';
import { formatProfilePlayingGoals, messages } from '@/locales/fa-IR';

const playingGoals = {
  options: playingGoalIds,
  label: (goal: PlayingGoal) => messages.profilePlayingGoalsOptions[goal],
  read: (profile: PlayerProfile) => profile.playingGoals,
  summary: formatProfilePlayingGoals,
  update: (version: number, goals: PlayingGoal[]) => ({ version, playingGoals: goals }),
  copy: {
    title: messages.profilePlayingGoals,
    edit: messages.profilePlayingGoalsEdit,
    save: messages.profilePlayingGoalsSave,
    saved: messages.profilePlayingGoalsSaved,
    required: messages.profilePlayingGoalsRequired,
    conflict: messages.profilePlayingGoalsConflict,
    saveDraft: messages.profilePlayingGoalsSaveDraft,
    useSaved: messages.profilePlayingGoalsUseSaved,
    unconfirmed: messages.profilePlayingGoalsUnconfirmed,
  },
};

export function ProfilePlayingGoalsEditor(props: ProfileOptionSetEditorProps) {
  return <ProfileOptionSetEditor {...props} optionSet={playingGoals} />;
}
