export function locationCatalogFixture() {
  const cities = [
    { id: 'city-a', label: 'شهر آزمایشی الف', active: true },
    { id: 'city-b', label: 'شهر آزمایشی ب', active: true },
    { id: 'city-c', label: 'شهر آزمایشی ج', active: true },
  ];
  const neighborhoods = new Map([
    ['city-a', [{ id: 'area-a', label: 'محله آزمایشی الف', active: true }]],
    ['city-c', [{ id: 'area-c', label: 'محله آزمایشی ج', active: true }]],
  ]);
  return {
    cities,
    neighborhoods,
    listCities: async () => cities,
    readCity: async (_client, cityId) => {
      const city = cities.find(({ id }) => id === cityId);
      return city ? { ...city, neighborhoods: neighborhoods.get(cityId) ?? [] } : null;
    },
  };
}
