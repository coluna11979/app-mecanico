// Colunas de mechanics que qualquer usuário logado pode ler (0248). O resto (CPF, PIX, endereço...) só sai pela
// view mechanics_private: o próprio mecânico vê a linha dele, o admin vê todas. Nunca usar select('*') em mechanics.
export const MECHANIC_PUBLIC_COLS =
  'id, profile_id, skills, vehicle_types, experience_years, hourly_rate, rating, total_jobs, is_available, neighborhood, city, state, current_lat, current_lng, last_location_update, created_at, is_embaixador' as const;
