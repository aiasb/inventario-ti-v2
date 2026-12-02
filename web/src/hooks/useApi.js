import { useCallback, useEffect, useState } from 'react';
import { api, qs } from '../api/client.js';

export function useFetch(path, params, deps = [], allPages = false) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    async function fetchData() {
      const first = await api.get(`${path}${qs(params)}`);
      if (!allPages || !first?.meta?.totalPages) return first;
      const data = [...first.data];
      for (let page = 2; active && page <= first.meta.totalPages; page += 1) {
        const next = await api.get(`${path}${qs({ ...params, page })}`);
        data.push(...next.data);
      }
      return { ...first, data };
    }
    fetchData()
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, JSON.stringify(params), reloadKey, allPages, ...deps]);

  return { data, loading, error, reload };
}

export function useFetchAll(path, params, deps) {
  return useFetch(path, params, deps, true);
}

export function useLookup(path) {
  const { data } = useFetchAll(path, { limit: 200 });
  return data?.data || [];
}
