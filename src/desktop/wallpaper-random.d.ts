/** 原版随机接口以单条地址返回，未接通时 data 为 null。 */
export function requestRandomWallpaper(
  category: string,
): Promise<{ data?: string | null; thumb?: string; status?: string; message?: string }>
