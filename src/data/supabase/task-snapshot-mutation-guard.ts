export interface TaskSnapshotGenerationToken {
  userId: string;
  generation: number;
}

/**
 * Tracks committed task-domain mutations for the active authenticated
 * workspace. A Snapshot may replace task state only when it captured the same
 * generation and the same user is still active when the read finishes.
 */
export class TaskSnapshotMutationGuard {
  private activeUserId: string | null;
  private generation = 0;

  constructor(activeUserId: string | null = null) {
    this.activeUserId = activeUserId;
  }

  activate(userId: string | null): void {
    if (this.activeUserId === userId) return;
    this.activeUserId = userId;
    this.generation = 0;
  }

  capture(userId: string): TaskSnapshotGenerationToken {
    return {
      userId,
      generation: this.activeUserId === userId ? this.generation : -1,
    };
  }

  commit(userId: string): boolean {
    if (this.activeUserId !== userId) return false;
    this.generation += 1;
    return true;
  }

  isCurrent(
    token: TaskSnapshotGenerationToken,
    activeUserId: string | null,
  ): boolean {
    return (
      activeUserId === token.userId &&
      this.activeUserId === token.userId &&
      this.generation === token.generation
    );
  }
}
