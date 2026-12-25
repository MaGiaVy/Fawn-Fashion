import { Suspense } from 'react';
import { ResetPasswordClient } from '@/components/auth/ResetPasswordClient';

export const metadata = {
  title: 'Đặt lại mật khẩu | Fawn',
};

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <ResetPasswordClient />
    </Suspense>
  );
}
