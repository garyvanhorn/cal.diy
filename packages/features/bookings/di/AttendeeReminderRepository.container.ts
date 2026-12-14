import { createContainer } from "@calcom/features/di/di";
import { DI_TOKENS } from "@calcom/features/di/tokens";
import type { PrismaAttendeeReminderRepository } from "../repositories/PrismaAttendeeReminderRepository";
import { moduleLoader } from "./AttendeeReminderRepository.module";

const container = createContainer();

export function getAttendeeReminderRepository(): PrismaAttendeeReminderRepository {
  moduleLoader.loadModule(container);
  return container.get<PrismaAttendeeReminderRepository>(DI_TOKENS.ATTENDEE_REMINDER_REPOSITORY);
}
