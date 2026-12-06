import {
  availabilityWindowIds,
  type AvailabilityWindow,
  type PlayerProfile,
} from '@tender/contracts';
import {
  ProfileOptionSetEditor,
  type ProfileOptionSetEditorProps,
} from './profile-option-set-editor';
import { formatAvailabilityWindow, formatWeeklyAvailability, messages } from '@/locales/fa-IR';

const availability = {
  options: availabilityWindowIds,
  label: formatAvailabilityWindow,
  read: (profile: PlayerProfile) => profile.weeklyAvailability?.windows,
  summary: formatWeeklyAvailability,
  update: (version: number, windows: AvailabilityWindow[]) => ({ version, windows }),
  copy: {
    title: messages.profileWeeklyAvailability,
    context: messages.profileWeeklyAvailabilityContext,
    edit: messages.profileWeeklyAvailabilityEdit,
    save: messages.profileWeeklyAvailabilitySave,
    saved: messages.profileWeeklyAvailabilitySaved,
    required: messages.profileWeeklyAvailabilityRequired,
    conflict: messages.profileWeeklyAvailabilityConflict,
    saveDraft: messages.profileWeeklyAvailabilitySaveDraft,
    useSaved: messages.profileWeeklyAvailabilityUseSaved,
    unconfirmed: messages.profileWeeklyAvailabilityUnconfirmed,
  },
};

export function ProfileWeeklyAvailabilityEditor(props: ProfileOptionSetEditorProps) {
  return <ProfileOptionSetEditor {...props} optionSet={availability} />;
}
