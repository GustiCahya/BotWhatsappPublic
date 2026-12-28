```markdown
# Product Requirements Document (PRD)
## WhatsApp Bot: Klinik Cantik Sehat (Bot)

**Version:** 1.0  
**Date:** 17 November 2026  
**Owner:** Product Team  
**Status:** Draft  

---

## 1. Overview

**Klinik Cantik Sehat (Bot)** adalah WhatsApp chatbot AI yang dirancang khusus untuk Klinik Cantik Sehat. Bot ini bertugas menangani booking treatment secara otomatis 24 jam, menjawab pertanyaan dasar, dan mengurangi beban admin.

Bot akan beroperasi di nomor WhatsApp Business resmi klinik dan menggunakan gaya bahasa yang ramah, natural, dan sopan (menggunakan "kak").

**Contoh percakapan nyata (dari requirement):**

```
Customer: Halo, besok masih ada slot facial?
Bot     : Halo kak! Besok ada slot facial jam 10.00, 13.00, dan 16.00. Mau jam berapa?
Customer: Jam 13.00
Bot     : Baik. Atas nama siapa?
Customer: Sari
Bot     : Booking facial untuk Sari, besok jam 13.00, sudah tercatat di sistem. Sampai ketemu!
```

---

## 2. Goals & Objectives

### Primary Goals
- Memungkinkan pasien booking treatment **24/7** tanpa perlu menunggu admin.
- Mengurangi volume chat manual admin minimal **60–70%**.
- Menurunkan no-show rate melalui konfirmasi & reminder otomatis.
- Memberikan pengalaman booking yang cepat, jelas, dan profesional.

### Success Metrics (KPI)
| Metric                        | Target (3 bulan)      |
|-------------------------------|-----------------------|
| % Booking via Bot             | ≥ 50% dari total booking |
| Response Time                 | < 5 detik             |
| Completion Rate Booking Flow  | ≥ 75%                 |
| No-show Rate                  | Turun ≥ 30%           |
| Admin Chat Volume Reduction   | ≥ 60%                 |
| CSAT (Customer Satisfaction)  | ≥ 4.5 / 5             |

---

## 3. Target Users

- **Primary:** Calon pasien & pasien existing Klinik Cantik Sehat (wanita usia 18–45 tahun).
- **Secondary:** Admin klinik yang menerima handover dari bot.

---

## 4. Core Features

### 4.1 Booking Treatment (Core Flow)
Bot harus mampu menyelesaikan booking dengan alur seperti contoh di atas.

**Required Steps:**
1. Deteksi intent booking (contoh: “slot facial”, “booking facial”, “mau facial besok”).
2. Cek ketersediaan slot real-time.
3. Tawarkan slot yang tersedia.
4. Konfirmasi pilihan jam.
5. Minta nama pasien.
6. Konfirmasi booking + simpan ke sistem.
7. Kirim ringkasan booking.

**Supported Treatments (Phase 1):**
- Facial
- (Dapat ditambah kemudian: Laser, Peeling, Injection, dll)

### 4.2 Fitur Pendukung Wajib
| Fitur                        | Deskripsi |
|-----------------------------|-----------|
| Cek Ketersediaan Slot       | Bot menampilkan jam kosong berdasarkan treatment & tanggal |
| Multi-tanggal               | Support “besok”, “lusa”, “hari ini”, atau tanggal spesifik |
| Konfirmasi Booking          | Kirim ringkasan + ID booking |
| Reminder Otomatis           | H-1 dan H-0 (pagi hari) |
| Human Handover              | Tombol / keyword “admin” / “bicara dengan orang” |
| FAQ Dasar                   | Harga, lokasi, jam operasional, apa itu facial, dll |
| Reschedule / Cancel         | Pasien bisa ubah atau batalkan booking via bot |

### 4.3 Bahasa & Tone of Voice
- Ramah dan sopan (selalu pakai “kak”)
- Natural & tidak kaku
- Singkat dan jelas
- Gunakan emoji secukupnya (✨, 📅, ✅)

---

## 5. User Flows

### 5.1 Happy Path – Booking Facial (Sesuai Contoh)
1. User kirim pesan mengandung intent booking facial + waktu.
2. Bot cek ketersediaan → tampilkan slot.
3. User pilih jam.
4. Bot minta nama.
5. User berikan nama.
6. Bot konfirmasi booking berhasil + simpan data.
7. Bot kirim ringkasan.

### 5.2 Alternative Flows
- User tanya harga dulu → Bot jawab → tawarkan booking.
- Slot penuh → Bot tawarkan tanggal lain.
- User tidak tahu treatment → Bot tanya keluhan / rekomendasi sederhana.
- User bilang “admin” → Langsung handover ke manusia.

---

## 6. Functional Requirements

| ID     | Requirement                                                                 | Priority |
|--------|-----------------------------------------------------------------------------|----------|
| FR-01  | Bot dapat mendeteksi intent booking treatment                               | High     |
| FR-02  | Bot terintegrasi dengan sistem jadwal klinik (real-time availability)       | High     |
| FR-03  | Bot dapat menyimpan booking (Nama, Treatment, Tanggal, Jam, No. WA)         | High     |
| FR-04  | Bot mengirim konfirmasi booking yang jelas                                  | High     |
| FR-05  | Bot mengirim reminder otomatis H-1 dan H-0                                  | High     |
| FR-06  | Bot memiliki tombol/keyword handover ke admin                               | High     |
| FR-07  | Bot dapat menjawab FAQ dasar (harga, lokasi, jam buka, dll)                 | Medium   |
| FR-08  | Bot mendukung reschedule & cancel booking                                   | Medium   |
| FR-09  | Bot mencatat seluruh percakapan di dashboard admin                          | High     |
| FR-10  | Bot dapat handle multiple treatment (scalable)                              | Medium   |

---

## 7. Non-Functional Requirements

- **Availability:** 24/7 (uptime ≥ 99.5%)
- **Response Time:** ≤ 3–5 detik
- **Bahasa:** Bahasa Indonesia natural + campur bahasa sehari-hari
- **Keamanan:** Data pasien terenkripsi, sesuai standar WhatsApp Business API
- **Scalability:** Mampu handle minimal 500–1000 percakapan/hari di fase awal

---

## 8. Technical Requirements

- Platform: WhatsApp Business Platform (Cloud API)
- Integrasi:
  - Sistem booking / calendar klinik
  - Database pasien & appointment
  - Dashboard admin (shared inbox)
- AI Engine: Dapat menggunakan rule-based + LLM (untuk natural language)
- Logging: Semua percakapan tersimpan dan searchable

---

## 9. Out of Scope (Phase 1)

- Diagnosis medis / saran treatment yang bersifat klinis
- Pembayaran online di dalam chat
- Integrasi dengan sistem rekam medis lengkap
- Multi-bahasa (selain Bahasa Indonesia)
- Broadcast marketing massal

---

## 10. Future Enhancements (Phase 2+)

- Rekomendasi treatment berdasarkan keluhan
- Paket treatment & membership
- Follow-up after treatment
- Integrasi payment gateway
- Multi-cabang support
- Voice note handling

---

## 11. Assumptions & Dependencies

- Klinik memiliki sistem jadwal yang bisa diintegrasikan (API / Google Calendar / custom).
- Ada admin yang standby untuk handle handover.
- Klinik sudah memiliki WhatsApp Business API yang verified.

---

## 12. Open Questions

1. Apakah bot perlu menampilkan harga saat proses booking?
2. Apakah perlu deposit / DP untuk mengunci slot?
3. Berapa lama slot di-hold sebelum dibatalkan otomatis jika tidak dikonfirmasi?
4. Apakah bot perlu menanyakan nomor HP tambahan atau cukup dari WhatsApp?

---

**Dokumen ini akan di-update setelah feedback dari stakeholder.**

---
*End of PRD*
```