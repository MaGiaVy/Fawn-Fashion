import { Suspense } from 'react';
import { VerifyEmailClient } from '@/components/auth/VerifyEmailClient';

export const metadata = {
  title: 'Xác thực Email | Fawn',
};

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <VerifyEmailClient />
    </Suspense>
  );
}
