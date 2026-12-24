export type UserRole = "TRAVELER" | "GUARDIAN";

export type User = {
  id: string;
  name: string;
  phone: string | null;
  email?: string | null;
  role: UserRole;
  is_verified: boolean;
  created_at: string;
};

export type OtpRequestResponse = {
  message: string;
  expires_in_seconds: number;
  dev_otp?: string | null;
};

export type AuthSession = {
  access_token: string;
  token_type: "bearer";
  user: User;
};

export type Guardian = {
  id: string;
  user_id: string;
  name: string;
  phone_masked: string;
  rating_average: number;
  rating_count: number;
  is_verified: boolean;
  is_active: boolean;
  lat: number;
  lng: number;
  distance_km: number;
};

export type LocationPayload = {
  lat: number;
  lng: number;
  accuracy_meters?: number | null;
  heading?: number | null;
  speed_mps?: number | null;
};

export type SOSResponse = {
  id: string;
  traveler_id: string;
  lat: number;
  lng: number;
  message?: string | null;
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
  created_at: string;
  notified_guardians: number;
};

export type RealtimeEvent = {
  type: string;
  payload?: Record<string, unknown>;
};

export type TicketMode = "AIR" | "TRAIN" | "BUS";
export type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";
export type TripType = "ONE_WAY" | "ROUND_TRIP" | "MULTI_CITY";

export type AirportSuggestion = {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  country_name: string;
};

export type TrainStationSuggestion = {
  code: string;
  name: string;
  city: string;
  state: string;
};

export type TicketFlightLegPayload = {
  origin: string;
  destination: string;
  departure_date: string;
};

export type TicketSearchPayload = {
  mode: TicketMode;
  origin: string;
  destination: string;
  departure_date: string;
  return_date?: string | null;
  trip_type?: TripType | null;
  legs?: TicketFlightLegPayload[] | null;
  adults: number;
  children: number;
  infants: number;
  cabin_class?: CabinClass | null;
  currency?: string | null;
  language?: string | null;
  max_stops?: number | null;
  airlines?: string[] | null;
  earliest_departure_hour?: number | null;
  latest_departure_hour?: number | null;
  earliest_arrival_hour?: number | null;
  latest_arrival_hour?: number | null;
  max_duration_minutes?: number | null;
  connecting_airports?: string[] | null;
  min_layover_minutes?: number | null;
  max_layover_minutes?: number | null;
  less_emissions_only?: boolean;
  max_price?: number | null;
  carry_on_bags?: number;
  checked_bags?: number;
  hide_separate_and_self_transfer?: boolean;
  exclude_basic_economy?: boolean;
};

export type TicketProviderResult = {
  provider_id: string;
  provider_name: string;
  mode: TicketMode;
  deeplink_url: string;
  source_home_url: string;
  live_price_supported: boolean;
  fare_display?: string | null;
  currency?: string | null;
  search_hint: string;
  redirect_label: string;
  notes: string[];
};

export type TicketFlightSegment = {
  from_airport_code: string;
  from_airport_name: string;
  to_airport_code: string;
  to_airport_name: string;
  departure_date: string;
  departure_time: string;
  arrival_date: string;
  arrival_time: string;
  duration_minutes: number;
  plane_type: string;
};

export type TicketCarbonEmission = {
  emission_grams: number;
  typical_on_route_grams: number;
};

export type TicketFlightItinerary = {
  result_type: string;
  price: number;
  currency: string;
  airlines: string[];
  airline_codes: string[];
  segments: TicketFlightSegment[];
  stops: number;
  total_duration_minutes: number;
  carbon: TicketCarbonEmission;
};

export type TicketAirlineMetadata = {
  code: string;
  name: string;
};

export type TicketAllianceMetadata = {
  code: string;
  name: string;
};

export type TicketFlightMetadata = {
  airlines: TicketAirlineMetadata[];
  alliances: TicketAllianceMetadata[];
};

export type TicketTrainResult = {
  train_number: string;
  train_name: string;
  train_type: string;
  train_type_description: string;
  from_station_code: string;
  from_station_name: string;
  to_station_code: string;
  to_station_name: string;
  source_station_code: string;
  source_station_name: string;
  destination_station_code: string;
  destination_station_name: string;
  departure_time: string;
  arrival_time: string;
  arrival_day_offset: number;
  duration_minutes: number;
  runs_on: string;
  classes: string[];
};

export type TicketSearchResponse = {
  mode: TicketMode;
  origin: string;
  destination: string;
  departure_date: string;
  return_date?: string | null;
  trip_type?: TripType | null;
  live_prices_available: boolean;
  flight_results?: TicketFlightItinerary[];
  flight_metadata?: TicketFlightMetadata | null;
  train_results?: TicketTrainResult[];
  currency?: string | null;
  flight_search_status?: string;
  train_search_status?: string;
  providers: TicketProviderResult[];
  message: string;
};

export type PlannerMode = "SAFE" | "GENERAL";

export type PlannerMessage = {
  role: "user" | "assistant";
  content: string;
};

export type PlannerChatMessage = PlannerMessage & {
  id?: string;
  created_at?: string;
};

export type PlannerChatState = {
  chat_id: string;
  mode: PlannerMode;
  destination_context: string | null;
  messages: PlannerChatMessage[];
  follow_ups_used: number;
  follow_ups_limit: number;
  can_follow_up: boolean;
  created_at: string;
  updated_at: string;
};

export type PlannerChatSummary = {
  chat_id: string;
  mode: PlannerMode;
  destination_context: string | null;
  title: string;
  preview: string;
  message_count: number;
  created_at: string;
  updated_at: string;
};

export type PlannerChatRequest = {
  mode: PlannerMode;
  destination_context?: string | null;
  messages: PlannerMessage[];
  new_chat?: boolean;
  chat_id?: string | null;
};

export type PlannerLimits = {
  max_chats_per_user: number;
  max_followups_per_chat: number;
};

export type PlannerChatResponse = {
  mode: PlannerMode;
  reply: string;
  model: string;
  created_at: string;
  fallback_used: boolean;
  diagnostic?: string | null;
  chat?: PlannerChatState | null;
};

export type PlannerStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; response: PlannerChatResponse }
  | { type: "error"; detail: string };

export type Coordinates = {
  lat: number;
  lng: number;
};
