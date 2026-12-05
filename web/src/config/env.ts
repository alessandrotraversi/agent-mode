// Único lugar do front que lê import.meta.env (gate G5).
// O npm run up injeta VITE_API_URL com o endereço da API desta cópia.
export const API_URL: string = import.meta.env.VITE_API_URL || 'http://localhost:4000'
