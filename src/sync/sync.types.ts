export type SyncDirection = 'yougile_to_gitlab' | 'gitlab_to_yougile';
export type SyncResult = Readonly<{
  direction: SyncDirection;
  result: 'created' | 'updated' | 'linked' | 'ignored_already_applied' | 'ignored_out_of_scope';
  sourceRef: string;
  targetRef?: string;
}>;
