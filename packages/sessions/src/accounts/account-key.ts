/** What an account is known by whatever it is called, among its list's: the person's own login, else when it was added. */
export function accountKey({ own, added, name }: { own: boolean; added?: string | undefined; name: string }): string {
  return own ? 'own' : (added ?? name)
}
