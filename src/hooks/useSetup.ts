"use client";

import { setupService } from "@/lib/services/setup";
import { useQuery } from "@tanstack/react-query";

export const useSalonSchedule = () => {
  return useQuery({
    queryKey: ["salon-schedule", "setup"],
    queryFn: () => setupService.getScheduleSetup(),
    staleTime: 60 * 1000, // Cache 1 phút, tự làm mới khi khách mở lại modal
  });
};
