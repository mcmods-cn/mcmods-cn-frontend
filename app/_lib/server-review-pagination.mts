import { reviewPagePath } from "./review-page.mts";

export const serverReviewPagePath = reviewPagePath("/api/v1/admin/server-reviews");
export { mergeReviewPage as mergeServerReviewPage } from "./review-page.mts";
