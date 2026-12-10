export const profileAvatars = [
  { id: "rose", label: "Avatar 1", file: "avatar1.png" },
  { id: "mint", label: "Avatar 2", file: "avatar2.png" },
  { id: "sunset", label: "Avatar 3", file: "avatar3.png" },
  { id: "ocean", label: "Avatar 4", file: "avatar4.png" },
  { id: "orchid", label: "Avatar 5", file: "avatar5.png" },
  { id: "slate", label: "Avatar 6", file: "avatar6.png" },
];

const avatarPaths = new Map(
  profileAvatars.map(({ id, file }) => [id, `../../profile/${file}`]),
);

export function getProfileAvatarUrl(avatarId) {
  const path = avatarPaths.get(avatarId);
  return path ? new URL(path, import.meta.url).href : "";
}
