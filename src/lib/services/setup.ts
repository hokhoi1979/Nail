import { supabase } from "../apis/client";

export interface WeeklyHourItem {
  day_of_week: number; // 0 = CN, 1 = T2 ... 6 = T7
  day_label: string;
  is_open: boolean;
  open_time: string; // "08:30:00"
  close_time: string; // "20:30:00"
}

export interface BookingSettingsItem {
  id: number;
  slot_step_minutes: number;
  max_concurrent_bookings: number;
}

export interface DateOverrideItem {
  override_date: string; // "YYYY-MM-DD"
  is_open: boolean;
  open_time: string | null;
  close_time: string | null;
  note: string | null;
}

export interface SalonScheduleSetupResponse {
  weekly_hours: WeeklyHourItem[];
  booking_settings: BookingSettingsItem;
  date_overrides: DateOverrideItem[];
}

export const setupService = {
  getScheduleSetup: async (): Promise<SalonScheduleSetupResponse> => {
    const { data, error } = await supabase.rpc("get_salon_schedule_setup");
    if (error) throw error;
    return data as SalonScheduleSetupResponse;
  },
};
