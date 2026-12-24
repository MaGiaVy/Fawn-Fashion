import { Suspense } from 'react';
import { DualEraAuthPage } from '@/components/auth/DualEraAuthPage';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <DualEraAuthPage initialTab="login" />
    </Suspense>
  );
}
