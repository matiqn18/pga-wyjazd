/**
 * Część zakładki „Mikołajki”. Zdarzenia łapie w obszarze całej zakładki, a wspólne dane
 * (własny zapis z serwera, poprzedni los) czyta z `view` (SantaView).
 */
export class SantaPart {
  constructor(view) {
    this.view = view;
    this.app = view.app;
  }

  get model() { return this.view.model; }
  get santa() { return this.view.santa; }
}
