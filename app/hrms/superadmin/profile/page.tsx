"use client";

import { useEffect } from "react";
import ProfilePage from "@/components/shared/profile-page";

export default function SuperadminProfilePage() {
  // PWA: Track when user returns to refresh profile data
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Could trigger a refetch here if needed
        console.log('Profile page became visible');
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  return <ProfilePage roleLabel="Super Admin" backHref="/hrms/superadmin" />;
}
