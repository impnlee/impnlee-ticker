'use strict';

const { fetchJson } = require('./http');
const { fillUrl, fillFormat } = require('./template');

const WEATHERAPI_BASE = 'https://api.weatherapi.com/v1';
const GEO_BASE = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';

// Open-Meteo gives a number for the sky. These are the short text labels.
const WMO_TEXT = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  56: 'Freezing drizzle',
  57: 'Freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers',
  81: 'Showers',
  82: 'Heavy showers',
  85: 'Snow showers',
  86: 'Snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Thunderstorm with hail',
};

function tidy(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function scrub(text, secret) {
  let out = String(text || '');
  if (secret) out = out.split(String(secret)).join('***');
  return out.slice(0, 500);
}

function redact(text, secret) {
  return scrub(text, secret) || 'Unknown error';
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function unitInfo(units) {
  return units === 'imperial'
    ? { temp: '°F', wind: 'mph' }
    : { temp: '°C', wind: 'km/h' };
}

function degree(value, unit) {
  const parsed = number(value);
  return parsed === null ? '' : `${Math.round(parsed)}${unit}`;
}

function weekday(dateText) {
  const time = Date.parse(`${dateText}T00:00:00Z`);
  if (Number.isNaN(time)) return '';
  return new Date(time).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

function wmoText(code) {
  const parsed = number(code);
  return parsed === null ? '' : (WMO_TEXT[Math.round(parsed)] || '');
}

// Turn a WeatherAPI.com current or forecast answer into one headline.
function buildWeatherApiItem(data, location, weather) {
  if (!data || typeof data !== 'object') throw new Error('The weather service gave an empty answer.');
  if (data.error) throw new Error(String(data.error.message || 'The weather service said no.'));

  const units = unitInfo(weather.units);
  const name = location.name || (data.location && data.location.name) || location.query || 'Weather';
  const current = data.current || null;
  const forecastDays = data.forecast && Array.isArray(data.forecast.forecastday) ? data.forecast.forecastday : [];

  let title = '';
  if (current) {
    const temp = degree(weather.units === 'imperial' ? current.temp_f : current.temp_c, units.temp);
    if (temp) {
      title = `${name}: ${temp}`;
      const condition = current.condition && current.condition.text;
      if (condition) title += `, ${condition}`;
      const wind = number(weather.units === 'imperial' ? current.wind_mph : current.wind_kph);
      if (wind !== null) title += `, wind ${Math.round(wind)} ${units.wind}`;
    }
  }

  if (weather.mode === 'forecast' && forecastDays.length > 0) {
    const parts = [];
    forecastDays.forEach((entry, index) => {
      const day = entry && entry.day;
      if (!day) return;
      const max = degree(weather.units === 'imperial' ? day.maxtemp_f : day.maxtemp_c, units.temp);
      const min = degree(weather.units === 'imperial' ? day.mintemp_f : day.mintemp_c, units.temp);
      if (!max || !min) return;
      if (index === 0 && title) {
        parts.push(`today ${max}/${min}`);
        return;
      }
      const condition = day.condition && day.condition.text;
      const label = index === 0 ? 'today' : weekday(entry.date);
      parts.push(`${label}${condition ? ` ${condition}` : ''} ${max}/${min}`);
    });
    if (parts.length > 0) title = title ? `${title} · ${parts.join(' · ')}` : `${name}: ${parts.join(' · ')}`;
  }

  if (!title) throw new Error('The answer held no weather data.');
  return {
    title: tidy(title),
    source: 'WeatherAPI.com',
    link: 'https://www.weatherapi.com/',
    published: new Date().toISOString(),
  };
}

function weatherApiUrl(location, weather) {
  const key = encodeURIComponent(weather.apiKey || '');
  const query = encodeURIComponent(location.query);
  if (weather.mode === 'forecast') {
    const days = Math.min(3, Math.max(1, Number(weather.forecastDays) || 1));
    return `${WEATHERAPI_BASE}/forecast.json?key=${key}&q=${query}&days=${days}&lang=en`;
  }
  return `${WEATHERAPI_BASE}/current.json?key=${key}&q=${query}&lang=en`;
}

async function fetchWeatherApi(location, weather) {
  const data = await fetchJson(weatherApiUrl(location, weather));
  return buildWeatherApiItem(data, location, weather);
}

async function openMeteoCoordinates(location) {
  const query = tidy(location.query);
  const pair = query.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (pair) return { lat: Number(pair[1]), lon: Number(pair[2]), foundName: '' };

  const url = `${GEO_BASE}?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;
  const data = await fetchJson(url);
  const first = data && Array.isArray(data.results) ? data.results[0] : null;
  if (!first) throw new Error('Location not found.');
  return { lat: first.latitude, lon: first.longitude, foundName: first.name || '' };
}

// Turn an Open-Meteo current or forecast answer into one headline.
function buildOpenMeteoItem(data, location, weather, foundName) {
  if (!data || typeof data !== 'object') throw new Error('The weather service gave an empty answer.');
  const units = unitInfo(weather.units);
  const name = location.name || foundName || location.query || 'Weather';
  const current = data.current || null;
  const daily = data.daily || null;

  let title = '';
  if (current) {
    const temp = degree(current.temperature_2m, units.temp);
    if (temp) {
      title = `${name}: ${temp}`;
      const condition = wmoText(current.weather_code);
      if (condition) title += `, ${condition}`;
      const wind = number(current.wind_speed_10m);
      if (wind !== null) title += `, wind ${Math.round(wind)} ${units.wind}`;
    }
  }

  if (weather.mode === 'forecast' && daily) {
    const dates = Array.isArray(daily.time) ? daily.time : [];
    const maxes = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
    const mins = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
    const codes = Array.isArray(daily.weather_code) ? daily.weather_code : [];
    const parts = [];
    dates.forEach((date, index) => {
      const max = degree(maxes[index], units.temp);
      const min = degree(mins[index], units.temp);
      if (!max || !min) return;
      if (index === 0 && title) {
        parts.push(`today ${max}/${min}`);
        return;
      }
      const condition = wmoText(codes[index]);
      const label = index === 0 ? 'today' : weekday(date);
      parts.push(`${label}${condition ? ` ${condition}` : ''} ${max}/${min}`);
    });
    if (parts.length > 0) title = title ? `${title} · ${parts.join(' · ')}` : `${name}: ${parts.join(' · ')}`;
  }

  if (!title) throw new Error('The answer held no weather data.');
  return {
    title: tidy(title),
    source: 'Open-Meteo',
    link: 'https://open-meteo.com/',
    published: new Date().toISOString(),
  };
}

async function fetchOpenMeteo(location, weather, foundName) {
  const units = weather.units === 'imperial' ? 'imperial' : 'metric';
  const params = new URLSearchParams({
    latitude: String(location.lat),
    longitude: String(location.lon),
    current: 'temperature_2m,weather_code,wind_speed_10m',
    temperature_unit: units === 'imperial' ? 'fahrenheit' : 'celsius',
    wind_speed_unit: units === 'imperial' ? 'mph' : 'kmh',
    timezone: 'auto',
  });
  if (weather.mode === 'forecast') {
    params.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min');
    params.set('forecast_days', String(Math.min(3, Math.max(1, Number(weather.forecastDays) || 1))));
  }
  const data = await fetchJson(`${FORECAST_BASE}?${params.toString()}`);
  return buildOpenMeteoItem(data, location, weather, foundName);
}

async function fetchCustomWeather(location, weather) {
  const name = tidy(location.name || location.query || 'Weather');
  const url = fillUrl(weather.customUrl, { location: location.query, key: weather.apiKey || '' });
  if (!/^https?:\/\//i.test(url)) throw new Error('The custom URL must start with http:// or https://.');
  const data = await fetchJson(url);
  const format = weather.customFormat || '{name}: {current.temp}';
  const title = tidy(fillFormat(format, { name, location: location.query }, data));
  if (!title) throw new Error('The format gave no text.');
  return { title, source: 'Weather', link: '', published: new Date().toISOString() };
}

async function fetchLocation(provider, location, weather) {
  if (provider === 'custom') return fetchCustomWeather(location, weather);
  if (provider === 'open-meteo') {
    const coords = await openMeteoCoordinates(location);
    const entry = { ...location, lat: coords.lat, lon: coords.lon };
    return fetchOpenMeteo(entry, weather, coords.foundName);
  }
  return fetchWeatherApi(location, weather);
}

// Read every location. One failed location does not stop the others.
async function collectWeather(weather) {
  if (!weather || weather.enabled !== true) return { enabled: false, items: [], errors: [] };

  const locations = (Array.isArray(weather.locations) ? weather.locations : []).filter((entry) => entry && entry.query);
  if (locations.length === 0) return { enabled: true, items: [], errors: ['No weather locations are set.'] };

  const provider = ['weatherapi', 'open-meteo', 'custom'].includes(weather.provider) ? weather.provider : 'weatherapi';
  if (provider === 'weatherapi' && !weather.apiKey) {
    return { enabled: true, items: [], errors: ['Add a WeatherAPI.com API key.'] };
  }
  if (provider === 'custom' && !weather.customUrl) {
    return { enabled: true, items: [], errors: ['Add a custom URL for the weather source.'] };
  }

  const results = await Promise.allSettled(locations.map((location) => fetchLocation(provider, location, weather)));
  const items = [];
  const errors = [];
  const secret = weather.apiKey || '';
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const item = result.value;
      if (secret) {
        item.title = scrub(item.title, secret);
        item.link = scrub(item.link, secret);
      }
      items.push(item);
      return;
    }
    const label = locations[index].name || locations[index].query;
    const message = redact((result.reason && result.reason.message) || result.reason, secret);
    errors.push(`${label}: ${message}`);
    console.error(`[ticker] weather failed (${locations[index].query}): ${message}`);
  });

  return { enabled: true, items, errors };
}

module.exports = { collectWeather, buildWeatherApiItem, buildOpenMeteoItem };
