import axios from 'axios';
const defaultApiBaseUrl = import.meta.env.PROD
  ? 'https://it-asset-management-rtfa.onrender.com/api'
  : '/api';
const api=axios.create({baseURL:import.meta.env.VITE_API_BASE_URL || defaultApiBaseUrl});
api.interceptors.request.use((config)=>{const token=localStorage.getItem('itam-token');if(token)config.headers.Authorization=`Bearer ${token}`;return config;});
export default api;
