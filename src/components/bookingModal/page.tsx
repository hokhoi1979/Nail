"use client";

import { useCreateBooking, useBusySlots } from "@/hooks/useBookings";
import { useActiveServices } from "@/hooks/useServices";
import { useSalonSchedule } from "@/hooks/useSetup";
import type { ServiceType } from "@/lib/services/bookings";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";

type CalendarDay = {
  key: string;
  day: string;
  date: string;
  isToday: boolean;
  isOpen: boolean;
  openTime: string | null;
  closeTime: string | null;
  note: string | null;
};

type BookingModalProps = {
  selectedService: string;
  onServiceChange: (serviceId: string) => void;
  onClose: () => void;
};

const weekDays = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const serviceIds = {
  nail: "32ecf2e5-06cd-4c40-8fb9-cb6edfdb1b51",
  headSpa: "f3a642ab-d9a6-4297-8028-8941ee3b55f6",
  both: "016b38ff-f227-462d-9f61-12066c73d60f",
};
const serviceTypeById: Record<string, ServiceType> = {
  [serviceIds.nail]: "nail",
  [serviceIds.headSpa]: "gội đầu",
  [serviceIds.both]: "nail + gội đầu",
};

const formatDay = (date: Date) =>
  new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" }).format(
    date,
  );

const getDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

// Chuyển "08:30:00" hoặc "08:30" -> tổng số phút từ 00:00 (VD: 510)
const timeToMinutes = (timeStr: string): number => {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + (minutes || 0);
};

// Chuyển tổng số phút -> "HH:MM" (VD: 510 -> "08:30")
const minutesToTime = (totalMinutes: number): string => {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

export function BookingModal({
  selectedService,
  onServiceChange,
  onClose,
}: BookingModalProps) {
  const [selectedDateOverride, setSelectedDateOverride] = useState<
    string | null
  >(null);
  const [selectedTime, setSelectedTime] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");

  const { data: services = [] } = useActiveServices();
  const { data: scheduleSetup, isLoading: isLoadingSchedule } =
    useSalonSchedule();
  const createBooking = useCreateBooking();

  // 1. Tính trạng thái mở/đóng cửa cho 14 ngày tới dựa trên DB (date_overrides ưu tiên hơn weekly_hours)
  const calendarDays: CalendarDay[] = useMemo(() => {
    const today = new Date();
    return Array.from({ length: 14 }, (_, index) => {
      const date = new Date(today);
      date.setHours(12, 0, 0, 0);
      date.setDate(today.getDate() + index);

      const dateKey = getDateKey(date);
      const dayOfWeek = date.getDay();

      const override = scheduleSetup?.date_overrides.find(
        (o) => o.override_date === dateKey,
      );
      const weekly = scheduleSetup?.weekly_hours.find(
        (w) => w.day_of_week === dayOfWeek,
      );

      // Mặc định mở cửa trong lúc đang tải API lần đầu
      const isOpen = override
        ? override.is_open
        : weekly
          ? weekly.is_open
          : true;
      const openTime = override
        ? override.open_time
        : (weekly?.open_time ?? "08:30:00");
      const closeTime = override
        ? override.close_time
        : (weekly?.close_time ?? "20:30:00");

      return {
        key: dateKey,
        day: weekDays[dayOfWeek],
        date: formatDay(date),
        isToday: date.toDateString() === today.toDateString(),
        isOpen,
        openTime,
        closeTime,
        note: override?.note ?? null,
      };
    });
  }, [scheduleSetup]);

  // Chọn ngày mặc định là ngày mở cửa gần nhất nếu hôm nay salon nghỉ
  const selectedDate = useMemo(() => {
    if (selectedDateOverride) return selectedDateOverride;
    const firstOpenDay = calendarDays.find((d) => d.isOpen);
    return firstOpenDay ? firstOpenDay.key : calendarDays[0]?.key || "";
  }, [selectedDateOverride, calendarDays]);

  const currentDayInfo = useMemo(
    () => calendarDays.find((d) => d.key === selectedDate),
    [calendarDays, selectedDate],
  );

  // 2. Lấy danh sách các đơn đã đặt trong ngày đang chọn để đếm số ghế bận
  const dayStartISO = selectedDate
    ? new Date(`${selectedDate}T00:00:00`).toISOString()
    : "";
  const dayEndISO = selectedDate
    ? new Date(`${selectedDate}T23:59:59`).toISOString()
    : "";
  const { data: busySlots = [] } = useBusySlots(dayStartISO, dayEndISO);

  const selectedServiceItem = services.find(
    (service) => service.id === selectedService,
  );
  const selectedServiceType = serviceTypeById[selectedService];

  // 3. Tự động sinh danh sách khung giờ dựa theo giờ mở/đóng cửa, bước nhảy phút & số khách tối đa
  const generatedSlots = useMemo(() => {
    if (
      !currentDayInfo ||
      !currentDayInfo.isOpen ||
      !currentDayInfo.openTime ||
      !currentDayInfo.closeTime
    ) {
      return [];
    }

    const stepMinutes =
      scheduleSetup?.booking_settings?.slot_step_minutes ?? 45;
    const maxConcurrent =
      scheduleSetup?.booking_settings?.max_concurrent_bookings ?? 2;
    const serviceDuration = selectedServiceItem?.duration_minutes ?? 45;

    const openMins = timeToMinutes(currentDayInfo.openTime);
    const closeMins = timeToMinutes(currentDayInfo.closeTime);
    const now = new Date();

    const slots: Array<{
      time: string;
      isFull: boolean;
      isPast: boolean;
    }> = [];

    for (
      let currentMins = openMins;
      currentMins + serviceDuration <= closeMins;
      currentMins += stepMinutes
    ) {
      const timeStr = minutesToTime(currentMins);
      const slotStart = new Date(`${selectedDate}T${timeStr}:00`).getTime();
      const slotEnd = slotStart + serviceDuration * 60 * 1000;

      // Đếm số khách đang trùng khung giờ này
      const overlappingCount = busySlots.filter((b) => {
        const bStart = new Date(b.start_time).getTime();
        const bEnd = new Date(b.end_time).getTime();
        return slotStart < bEnd && slotEnd > bStart;
      }).length;

      // Khóa các khung giờ đã qua (cộng thêm 15 phút chuẩn bị nếu đặt trong hôm nay)
      const isPast = slotStart <= now.getTime() + 15 * 60 * 1000;

      slots.push({
        time: timeStr,
        isFull: overlappingCount >= maxConcurrent,
        isPast,
      });
    }

    return slots;
  }, [
    currentDayInfo,
    scheduleSetup,
    selectedServiceItem,
    selectedDate,
    busySlots,
  ]);

  const handleSelectDate = (dateKey: string) => {
    setSelectedDateOverride(dateKey);
    setSelectedTime(""); // Reset khung giờ đã chọn khi đổi ngày
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTime || !selectedServiceItem || !selectedServiceType) {
      console.error("Không thể đặt lịch: dịch vụ hoặc khung giờ chưa hợp lệ.");
      return;
    }

    const startDate = new Date(`${selectedDate}T${selectedTime}:00`);
    if (Number.isNaN(startDate.getTime())) {
      console.error("Không thể đặt lịch: ngày hoặc giờ không hợp lệ.");
      return;
    }

    const endDate = new Date(
      startDate.getTime() + selectedServiceItem.duration_minutes * 60 * 1000,
    );

    const bookingData = {
      customer_name: name.trim(),
      customer_phone: phone.trim(),
      customer_note: note,
      start_time: startDate.toISOString(),
      end_time: endDate.toISOString(),
      total_estimated_price: selectedServiceItem.price,
      service_type: selectedServiceType,
    };

    createBooking.mutate(
      {
        bookingData,
        selectedServices: [selectedServiceItem],
      },
      {
        onSuccess: () => {
          setSubmitted(true);
        },
        onError: (error) => {
          console.error("Booking error:", error);
        },
      },
    );
  };

  return (
    <div
      className="booking-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-title"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="
    booking-modal
    overflow-y-auto
    rounded-[28px]
    [scrollbar-width:thin]
    [scrollbar-color:#d6b8ad_transparent]
    [&::-webkit-scrollbar]:w-[6px]
    [&::-webkit-scrollbar-track]:bg-transparent
    [&::-webkit-scrollbar-thumb]:rounded-full
    [&::-webkit-scrollbar-thumb]:bg-[#d6b8ad]
    [&::-webkit-scrollbar-thumb:hover]:bg-[#ae8174]
    [&::-webkit-scrollbar-button]:hidden
  "
      >
        <button className="booking-close" aria-label="Đóng" onClick={onClose}>
          ×
        </button>
        {submitted ? (
          <div className="booking-success">
            <span className="success-mark">✓</span>
            <p className="luna-overline">TUỆ TUỆ ĐÃ NHẬN ĐƯỢC LỜI HẸN</p>
            <h2>
              Hẹn gặp bạn
              <br />
              <em>thật sớm.</em>
            </h2>
            <p>
              Thông tin đặt lịch của bạn đã được ghi nhận. Tuệ Tuệ sẽ liên hệ để
              xác nhận trong ít phút.
            </p>
            <button className="luna-primary" onClick={onClose}>
              Đóng cửa sổ <span></span>
            </button>
          </div>
        ) : (
          <>
            <div className="booking-heading">
              <p className="luna-overline">YOUR NEXT PAUSE</p>
              <h2 id="booking-title">
                Đặt lịch
                <em> của bạn.</em>
              </h2>
              <p>Chọn ngày và khung giờ phù hợp trong 2 tuần tới.</p>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="booking-step">
                <span>01</span>
                <div>
                  <label>Chọn ngày · 2 tuần tới</label>
                  <div className="date-picker">
                    {calendarDays.map((date) => (
                      <button
                        type="button"
                        disabled={!date.isOpen}
                        className={
                          selectedDate === date.key
                            ? "date-option active"
                            : "date-option"
                        }
                        style={
                          !date.isOpen
                            ? { opacity: 0.45, cursor: "not-allowed" }
                            : undefined
                        }
                        key={date.key}
                        onClick={() => handleSelectDate(date.key)}
                      >
                        <small>{date.day}</small>
                        <strong>{date.date.split("/")[0]}</strong>
                        {!date.isOpen ? (
                          <i>Nghỉ</i>
                        ) : (
                          date.isToday && <i>Hôm nay</i>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="booking-step">
                <span>02</span>
                <div>
                  <label>
                    Chọn khung giờ
                    {currentDayInfo?.note && (
                      <small style={{ marginLeft: 8, color: "#a66258" }}>
                        ({currentDayInfo.note})
                      </small>
                    )}
                  </label>

                  {isLoadingSchedule ? (
                    <p style={{ fontSize: 13, opacity: 0.7 }}>
                      Đang tải khung giờ làm việc...
                    </p>
                  ) : !currentDayInfo?.isOpen || generatedSlots.length === 0 ? (
                    <p style={{ fontSize: 13, color: "#a66258" }}>
                      Salon nghỉ hoặc không còn ca trống trong ngày này. Bạn vui
                      lòng chọn ngày khác nhé!
                    </p>
                  ) : (
                    <div className="time-grid">
                      {generatedSlots.map((slot) => {
                        const isDisabled = slot.isFull || slot.isPast;
                        return (
                          <button
                            type="button"
                            className={
                              selectedTime === slot.time
                                ? "time-option active"
                                : "time-option"
                            }
                            style={
                              isDisabled
                                ? { opacity: 0.45, cursor: "not-allowed" }
                                : undefined
                            }
                            key={slot.time}
                            onClick={() => setSelectedTime(slot.time)}
                            disabled={isDisabled}
                          >
                            {slot.time}
                            {slot.isFull && <small>Đã kín</small>}
                            {!slot.isFull && slot.isPast && (
                              <small>Đã qua</small>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="booking-step">
                <span>03</span>
                <div className="booking-fields">
                  <label>Thông tin của bạn</label>
                  <div className="field-row">
                    <input
                      required
                      name="name"
                      placeholder="Tên của bạn"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      style={{ fontSize: "16px" }}
                    />
                    <input
                      required
                      name="phone"
                      type="tel"
                      placeholder="Số điện thoại"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      style={{ fontSize: "16px" }}
                    />
                  </div>
                  <div className="service-choice">
                    <span className="service-choice-label">
                      Bạn quan tâm đến
                    </span>
                    <div
                      className="service-choice-options"
                      role="group"
                      aria-label="Chọn gói dịch vụ"
                    >
                      <button
                        type="button"
                        className={
                          selectedService === serviceIds.nail
                            ? "service-choice-option active"
                            : "service-choice-option"
                        }
                        onClick={() => onServiceChange(serviceIds.nail)}
                      >
                        Nail
                      </button>
                      <button
                        type="button"
                        className={
                          selectedService === serviceIds.headSpa
                            ? "service-choice-option active"
                            : "service-choice-option"
                        }
                        onClick={() => onServiceChange(serviceIds.headSpa)}
                      >
                        Gội đầu
                      </button>
                      <button
                        type="button"
                        className={
                          selectedService === serviceIds.both
                            ? "service-choice-option active"
                            : "service-choice-option"
                        }
                        onClick={() => onServiceChange(serviceIds.both)}
                      >
                        Nail + Gội đầu
                      </button>
                    </div>
                  </div>
                  <textarea
                    name="note"
                    rows={3}
                    placeholder="Bạn muốn Tuệ Tuệ lưu ý điều gì? (không bắt buộc)"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    style={{ fontSize: "16px" }}
                  />
                </div>
              </div>
              <button
                className="booking-submit"
                type="submit"
                disabled={
                  !selectedTime ||
                  !selectedServiceItem ||
                  createBooking.isPending
                }
              >
                Xác nhận đặt lịch <span></span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default BookingModal;
