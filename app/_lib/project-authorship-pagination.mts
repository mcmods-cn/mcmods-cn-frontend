import { reviewPagePath } from "./review-page.mts";

export const projectAuthorshipPagePath = reviewPagePath("/api/v1/admin/project-authorship-relations");
export { mergeReviewPage as mergeProjectAuthorshipPage } from "./review-page.mts";
