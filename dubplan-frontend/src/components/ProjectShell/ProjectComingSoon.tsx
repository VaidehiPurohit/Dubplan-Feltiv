import { Empty } from 'antd';
import { useProjectId } from '@hooks/useProjectId';
import ProjectShell, { ProjectTabKey } from './ProjectShell';

interface ProjectComingSoonProps {
  activeTab: ProjectTabKey;
}

// Shared placeholder body for the 7 project sub-pages that don't have real
// content yet (Script/Characters/Dialogues/Review/Casting/Schedule/
// Analytics — see plan doc's "Frontend phased build order" step 1). Reads
// `id` from the route itself so each page file stays a 3-5 line wrapper.
const ProjectComingSoon = ({ activeTab }: ProjectComingSoonProps) => {
  const id = useProjectId();

  return (
    <ProjectShell projectId={id} activeTab={activeTab}>
      <Empty description="Coming in a later phase" />
    </ProjectShell>
  );
};

export default ProjectComingSoon;
