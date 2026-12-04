ALTER TABLE "store_settings" ADD COLUMN "welcomeCouponCode" TEXT;
ALTER TABLE "store_settings" ADD COLUMN "welcomeCouponPercent" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "newsletter_subscribers" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'home',
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "step" TEXT NOT NULL DEFAULT 'd3',
    "nextSendAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "unsubscribeToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "newsletter_subscribers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "newsletter_subscribers_email_key" ON "newsletter_subscribers"("email");
CREATE UNIQUE INDEX "newsletter_subscribers_unsubscribeToken_key" ON "newsletter_subscribers"("unsubscribeToken");
CREATE INDEX "newsletter_subscribers_unsubscribedAt_step_nextSendAt_idx" ON "newsletter_subscribers"("unsubscribedAt", "step", "nextSendAt");
