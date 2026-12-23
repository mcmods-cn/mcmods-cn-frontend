export function communityCategoryLabel(t: (key: string) => string, kind: string, category: string) {
  const key = `communityPosts.categories.${kind}.${category}`;
  const label = t(key);
  return label === key ? category : label;
}
