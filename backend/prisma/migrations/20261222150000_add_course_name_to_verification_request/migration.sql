-- Persist the course specified by an employer for manual course-completion review.
ALTER TABLE "verification_requests" ADD COLUMN "courseName" TEXT;
